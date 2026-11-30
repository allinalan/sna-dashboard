// node tests/auth-client.test.js
// The page's side of who-may-do-what (2026-11-30): the AUTH block of
// index.html run on stubs, and a read of every call the page makes to the two
// storage scripts. A rep link's k lives in memory and sessionStorage only,
// never localStorage; a credential never rides in a URL; the old shared word
// is gone from the page. Synthetic values only.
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
/* load the block as a page at `search` would, with these browser stores */
function page(search, opts){
  const o = opts || {};
  const session = o.session || store(), local = o.local || store();
  const REP_PARAM = (new URLSearchParams(search).get("rep") || "").trim();
  const api = new Function("location", "sessionStorage", "localStorage", "REP_PARAM",
    m[1] + "\n;return {REP_SIG, snaAuth, authProblem, coachKey};")({search}, session, local, REP_PARAM);
  return Object.assign(api, {session, local});
}
const K = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";   // 32 characters, the shape of a real k

let n = 0, failed = 0;
const t = (name, fn) => { try{ fn(); n++; } catch(e){ failed++; console.error("FAIL: " + name + "\n  " + (e && e.message)); } };

t("a signed link's k is sent as {rep, k} and kept in sessionStorage, never localStorage", () => {
  const p = page("?rep=r07&k=" + K);
  assert.strictEqual(p.REP_SIG, K);
  assert.deepStrictEqual(p.snaAuth(), {rep:"r07", k:K});
  assert.strictEqual(p.session.getItem("sna_rep_k::r07"), K);
  assert.strictEqual(p.local.d.size, 0);
});
t("a reload without k in the address bar still has it, from this tab's sessionStorage", () => {
  const session = store();
  page("?rep=r07&k=" + K, {session});
  const again = page("?rep=r07", {session});
  assert.deepStrictEqual(again.snaAuth(), {rep:"r07", k:K});
});
t("another rep's k from the same tab is never reused", () => {
  const session = store();
  page("?rep=r07&k=" + K, {session});
  const other = page("?rep=r08", {session});
  assert.strictEqual(other.REP_SIG, "");
  assert.deepStrictEqual(other.snaAuth(), {});
});
t("a rep link wins over a coach key in the same browser", () => {
  const local = store(); local.setItem("sna_coach_key", "test-coach-key-not-real");
  assert.deepStrictEqual(page("?rep=r07&k=" + K, {local}).snaAuth(), {rep:"r07", k:K});
});
t("the coach view, and an unsigned ?rep= link in a coach's browser, send the coach key", () => {
  const local = store(); local.setItem("sna_coach_key", "test-coach-key-not-real");
  assert.deepStrictEqual(page("", {local}).snaAuth(), {key:"test-coach-key-not-real"});
  assert.deepStrictEqual(page("?embed=1", {local}).snaAuth(), {key:"test-coach-key-not-real"});
  assert.deepStrictEqual(page("?rep=r07", {local}).snaAuth(), {key:"test-coach-key-not-real"});
});
t("no key and no k: no credential at all (the embed trick gets nothing)", () => {
  assert.deepStrictEqual(page("?embed=1").snaAuth(), {});
  assert.deepStrictEqual(page("?rep=r07").snaAuth(), {});
});
t("what a refusal says depends on who was refused", () => {
  assert.ok(/new personal link/.test(page("?rep=r07&k=" + K).authProblem()));
  assert.ok(/missing its key/.test(page("?rep=r07").authProblem()));
  const local = store(); local.setItem("sna_coach_key", "x");
  assert.ok(/coach key was refused/.test(page("", {local}).authProblem()));
  assert.ok(/Enter the coach key/.test(page("").authProblem()));
});

/* ── every call the page makes to the two storage scripts ── */
t("the shared word is gone: no token in the page's config or in any request", () => {
  assert.ok(!/SKILLS_TOKEN/.test(src));
  assert.ok(!/[?&]token=/.test(src));
  assert.ok(!/\btoken\s*:/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "a token field is still built somewhere");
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
t("the rep's k is never written to localStorage", () => {
  assert.ok(!/localStorage\.setItem\([^)]*sna_rep_k/.test(src));
  assert.ok(!/localStorage\.setItem\([^)]*REP_SIG/.test(src));
});

if(failed){ console.error(`\n${failed} failing`); process.exit(1); }
console.log(`all ${n} passed`);
