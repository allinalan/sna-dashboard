// node tests/auth-client.test.js
// The page's side of who-may-do-what (SNA auth v2, 2026-11-30): the AUTH block
// of index.html run on stubs, and a read of every call the page makes to the
// three scripts. A rep link's token comes from the part after # only, lives in
// memory and sessionStorage, never localStorage, and leaves the address bar and
// the history entry at once; a credential never rides in a URL; the old shared
// word and the public sheet read are gone from the page. Synthetic values only.
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const m = src.match(/\/\*AUTH_BEGIN\*\/([\s\S]*?)\/\*AUTH_END\*\//);
if(!m){ console.error("FAIL: no AUTH block in index.html"); process.exit(1); }

function store(){
  const d = new Map();
  return {d, getItem:k => (d.has(k) ? d.get(k) : null), setItem:(k, v) => d.set(k, String(v)), removeItem:k => d.delete(k)};
}
/* load the block as a page at `search` + `hash` would, with these browser stores */
function page(search, hash, opts){
  const o = opts || {};
  const session = o.session || store(), local = o.local || store();
  const REP_PARAM = (new URLSearchParams(search).get("rep") || "").trim();
  const loc = {search, hash:hash || "", pathname:"/sna-dashboard/"};
  const history = {state:null, calls:[], replaceState(st, t, url){ this.calls.push(url); }};
  const api = new Function("location", "sessionStorage", "localStorage", "REP_PARAM", "history",
    m[1] + "\n;return {REP_SIG, HASH_TAB, snaAuth, authProblem, coachKey};")(loc, session, local, REP_PARAM, history);
  return Object.assign(api, {session, local, history});
}
const K = "3.20900.AbCdEfGhIjKlMnOpQrStUvWxYz012345";   // the shape of a real token: v.e.sig

let n = 0, failed = 0;
const t = (name, fn) => { try{ fn(); n++; } catch(e){ failed++; console.error("FAIL: " + name + "\n  " + (e && e.message)); } };

t("a link's token after # is sent as {rep, k} and kept in sessionStorage, never localStorage", () => {
  const p = page("?rep=r07", "#k=" + K);
  assert.strictEqual(p.REP_SIG, K);
  assert.deepStrictEqual(p.snaAuth(), {rep:"r07", k:K});
  assert.strictEqual(p.session.getItem("sna_rep_k::r07"), K);
  assert.strictEqual(p.local.d.size, 0);
});
t("the token leaves the address bar and the history entry at once; the rest of the # stays", () => {
  const p = page("?rep=r07", "#k=" + K);
  assert.deepStrictEqual(p.history.calls, ["/sna-dashboard/?rep=r07"]);
  const q = page("?rep=r07", "#k=" + encodeURIComponent(K) + "&tab=skills");
  assert.deepStrictEqual(q.history.calls, ["/sna-dashboard/?rep=r07#tab=skills"]);
  assert.strictEqual(q.HASH_TAB, "skills");
  assert.strictEqual(q.REP_SIG, K);
});
t("no token in the #: the address bar is left alone", () => {
  assert.deepStrictEqual(page("?rep=r07", "#skills").history.calls, []);
  assert.strictEqual(page("?rep=r07", "#skills").HASH_TAB, "skills");
});
t("a k in the query string is not a credential (only the part after # is read)", () => {
  const p = page("?rep=r07&k=" + K, "");
  assert.strictEqual(p.REP_SIG, "");
  assert.deepStrictEqual(p.snaAuth(), {});
});
t("a reload without the # still has the token, from this tab's sessionStorage", () => {
  const session = store();
  page("?rep=r07", "#k=" + K, {session});
  const again = page("?rep=r07", "", {session});
  assert.deepStrictEqual(again.snaAuth(), {rep:"r07", k:K});
});
t("another rep's token from the same tab is never reused", () => {
  const session = store();
  page("?rep=r07", "#k=" + K, {session});
  const other = page("?rep=r08", "", {session});
  assert.strictEqual(other.REP_SIG, "");
  assert.deepStrictEqual(other.snaAuth(), {});
});
t("a rep link wins over a coach key in the same browser", () => {
  const local = store(); local.setItem("sna_coach_key", "test-coach-key-not-real");
  assert.deepStrictEqual(page("?rep=r07", "#k=" + K, {local}).snaAuth(), {rep:"r07", k:K});
});
t("the coach view, and an unsigned ?rep= link in a coach's browser, send the coach key", () => {
  const local = store(); local.setItem("sna_coach_key", "test-coach-key-not-real");
  assert.deepStrictEqual(page("", "", {local}).snaAuth(), {key:"test-coach-key-not-real"});
  assert.deepStrictEqual(page("?embed=1", "", {local}).snaAuth(), {key:"test-coach-key-not-real"});
  assert.deepStrictEqual(page("?rep=r07", "", {local}).snaAuth(), {key:"test-coach-key-not-real"});
});
t("no key and no token: no credential at all (the embed trick gets nothing)", () => {
  assert.deepStrictEqual(page("?embed=1").snaAuth(), {});
  assert.deepStrictEqual(page("?rep=r07").snaAuth(), {});
});
t("what a refusal says depends on who was refused and the script's reason", () => {
  const rep = page("?rep=r07", "#k=" + K);
  assert.ok(/missing its key/.test(page("?rep=r07").authProblem("link_invalid")));
  assert.ok(/expired/.test(rep.authProblem("link_expired")));
  assert.ok(/newer link/.test(rep.authProblem("link_replaced")));
  assert.ok(/new personal link/.test(rep.authProblem("link_invalid")));
  assert.ok(/new personal link/.test(rep.authProblem(undefined)));
  const local = store(); local.setItem("sna_coach_key", "x");
  assert.ok(/coach key was refused/.test(page("", "", {local}).authProblem("coach_key_invalid")));
  assert.ok(/Enter the coach key/.test(page("").authProblem("no_credential")));
});
t("nobody is told they are shut out by other people's wrong tries (the lockout fix): 'locked' only means an old script", () => {
  const local = store(); local.setItem("sna_coach_key", "x");
  const repMsg = page("?rep=r07", "#k=" + K).authProblem("locked"), coachMsg = page("", "", {local}).authProblem("locked");
  for(const msg of [repMsg, coachMsg]){
    assert.ok(!/too many|repeated|15 minutes|paused|wait/i.test(msg), msg);
  }
  assert.ok(/try again later|text Alan/i.test(repMsg), repMsg);
  assert.ok(/before the lockout fix/.test(coachMsg) && /key was kept/.test(coachMsg), coachMsg);
});
t("no message repeats the token, the RepID or the key", () => {
  const local = store(); local.setItem("sna_coach_key", "coach-key-value-xyz");
  for(const why of ["no_credential", "link_invalid", "link_replaced", "link_expired", "locked", "not_configured", "coach_key_invalid"]){
    for(const p of [page("?rep=r07", "#k=" + K), page("", "", {local})]){
      const msg = p.authProblem(why);
      assert.ok(!msg.includes(K) && !msg.includes("AbCdEf") && !msg.includes("r07") && !msg.includes("coach-key-value"), why);
    }
  }
});

/* ── every call the page makes to the two storage scripts ── */
t("the shared word is gone: no token in the page's config or in any request", () => {
  assert.ok(!/SKILLS_TOKEN/.test(src));
  assert.ok(!/[?&]token=/.test(src));
  assert.ok(!/\btoken\s*:/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "a token field is still built somewhere");
});
t("the performance data is no longer read from a public sheet", () => {
  assert.ok(!/docs\.google\.com\/spreadsheets\/d\//.test(src), "a spreadsheet URL is still in the page");
  assert.ok(!/gviz/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "gviz is still used");
  assert.ok(!/SHEET_ID/.test(src), "CONFIG still names the sheet");
});
t("the data load is one POST perfData to the check-in script carrying snaAuth()", () => {
  const i = src.indexOf("async function loadPerf(){");
  assert.ok(i > 0);
  const fn = src.slice(i, i + 700);
  assert.ok(/action:"perfData"/.test(fn) && /snaAuth\(\)/.test(fn) && /fetch\(CONFIG\.WEBAPP_URL,\{method:"POST"/.test(fn));
  assert.ok(/err\.refused=true/.test(fn), "an unauthorized answer must be told apart from a network failure");
});
t("a refused credential clears what was shown, has its own screen, and is not retried every minute", () => {
  assert.ok(/function forgetData\(\)\{/.test(src) && /forgetData\(\);/.test(src));
  assert.ok(/id="refused"/.test(src) && /id="refused-why"/.test(src));
  assert.ok(/if\(MODE==="refused"&&!manual\)return;/.test(src));
});
t("the coach view's 🔗 copies a signed link from the check-in script, never a hand-built ?rep= link", () => {
  assert.ok(!/const repLink=/.test(src), "the page still builds an unsigned rep link to hand out");
  const i = src.indexOf("async function copyRepLink(");
  assert.ok(i > 0);
  const fn = src.slice(i, i + 700);
  assert.ok(/action:"repLinks"/.test(fn) && /snaAuth\(\)/.test(fn) && /fetch\(CONFIG\.WEBAPP_URL,\{method:"POST"/.test(fn));
});
t("every link off the page leaves no Referer", () => {
  assert.ok(/<meta name="referrer" content="no-referrer">/.test(src));
});
t("no credential is ever put in a URL", () => {
  for(const re of [/[?&]key=/, /[?&]k=["'`+]/, /URL\s*\+\s*["'`][^"'`]*\b(key|k)=/])
    assert.ok(!re.test(src), "found " + re);
});
t("every write to the Skills script carries snaAuth()", () => {
  const posts = src.match(/fetch\(CONFIG\.SKILLS_URL,\{method:"POST"[\s\S]{0,260}/g) || [];
  assert.ok(posts.length >= 4, "expected the read, seed, save and catalog calls; found " + posts.length);
  const bodies = ["action:\"read\"", "action:\"seedCatalog\"", "action:\"saveSkills\"", "action:\"saveCatalog\""];
  for(const b of bodies) assert.ok(src.includes(b), b);
  const near = (needle, span) => { const i = src.indexOf(needle); return src.slice(Math.max(0, i - span), i + span); };
  for(const b of bodies) assert.ok(/snaAuth\(\)|\bauth\b/.test(near(b, 420)), b + " is sent without the credential");
});
t("the hub feed sends the credential in a POST body, and its plain GET carries none", () => {
  assert.ok(/fetch\(CONFIG\.HUB_SYNC_URL,\{method:"POST"/.test(src));
  assert.ok(/HUB_SYNC_URL: "[^"?]*"/.test(src), "HUB_SYNC_URL must not carry a query string");
});
t("the rep's token is never written to localStorage", () => {
  assert.ok(!/localStorage\.setItem\([^)]*sna_rep_k/.test(src));
  assert.ok(!/localStorage\.setItem\([^)]*REP_SIG/.test(src));
});

if(failed){ console.error(`\n${failed} failing`); process.exit(1); }
console.log(`all ${n} passed`);
