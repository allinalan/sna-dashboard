// node tests/sna-auth.test.js   (sharpninja: node appsscript/tests/sna-auth.test.js)
// The SNA auth v2 block, run on its own under node. THIS FILE IS THE SAME TEXT in
// sna-dashboard, sna-master-hub and sharpninja: it finds whichever of the three
// scripts sits next to it, pins the block's hash and a signature vector (so the
// three copies can't drift apart), and checks every rule the block makes:
// coach key strength, link versions, expiry, revocation, the rotation window,
// cross-mentee isolation, that a broken cache or registry fails closed, and
// (the lockout fix) that no amount of wrong guesses ever refuses a right
// credential, while a wrong one never reaches the registry sheet. A mutation
// check at the end runs the lockout cases against a block that still pauses
// and expects them to fail. Synthetic secrets and RepIDs only.
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const GS = ["../SNA-Skills-Sync.gs", "../SharpNinja-Hub-Sync.gs", "../SharpNinja-Setup.gs"]
  .map(p => path.join(__dirname, p)).find(p => fs.existsSync(p));
const SRC = fs.readFileSync(GS, "utf8").replace(/\r\n/g, "\n");
const m = SRC.match(/\/\*SNA_AUTH_BEGIN\*\/[\s\S]*?\/\*SNA_AUTH_END\*\//);
if(!m){ console.error("FAIL: no SNA_AUTH block in " + path.basename(GS)); process.exit(1); }
const BLOCK = m[0];
/* change the block in all three repos, then this hash in all three tests */
const BLOCK_SHA256 = "9dbadea15f2ee4beee74260d65a352f01bcde8086857592f3798eb8948bd32ba";

const COACH = "Zq8-tV3xR_mK2pL7wN4bY9c";               // 23 characters, invented
const SECRET = "sna-test-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER = "sna-test-secret-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const DAY = 86400000;
const b64u = buf => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/* the signature, computed here independently of the block */
const sig = (secret, id, v, e) => b64u(crypto.createHmac("sha256", secret).update("sna-link-v2|" + id + "|" + v + "|" + e).digest()).slice(0, 32);
const tok = (id, v, e, secret) => v + "." + e + "." + sig(secret || SECRET, id, v, e);

/* fakes: Script Properties, a script cache with expiry, one registry sheet, the
   slice of Utilities the block uses, a clock, and the execution log (console).
   `block` replaces the pinned text (the mutation check only). */
function world(opts, block){
  const o = opts || {};
  const st = {now:Date.parse(o.now || "2026-11-30T18:00:00Z"), props:Object.assign({COACH_KEY:COACH, REP_LINK_SECRET:SECRET, REP_LINK_REGISTRY_ID:"reg1"}, o.props || {}),
              cache:new Map(), cacheDown:false, reg:o.reg || [["RepID", "Version", "Revoked", "UpdatedAt", "UpdatedBy", "Note"]], regReads:0, regOpens:0, regDown:false,
              logs:[]};
  const signed = buf => Array.from(buf, b => (b > 127 ? b - 256 : b));
  const asBuf = v => (typeof v === "string" ? Buffer.from(v, "utf8") : Buffer.from(v.map(b => b & 255)));
  const Utilities = {
    Charset:{UTF_8:"UTF_8"}, DigestAlgorithm:{SHA_256:"SHA_256"},
    computeDigest:(alg, v) => signed(crypto.createHash("sha256").update(asBuf(v)).digest()),
    computeHmacSha256Signature:(v, k) => signed(crypto.createHmac("sha256", asBuf(k)).update(asBuf(v)).digest()),
    base64EncodeWebSafe:bytes => Buffer.from(bytes.map(b => b & 255)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_")
  };
  const PropertiesService = {getScriptProperties:() => ({getProperty:k => (k in st.props ? st.props[k] : null)})};
  const CacheService = {getScriptCache:() => {
    if(st.cacheDown) throw new Error("Service Cache failed");
    return {
      get:k => { const e = st.cache.get(k); return e && e.until > st.now ? e.v : null; },
      put:(k, v, s) => { st.cache.set(k, {v:String(v), until:st.now + (s || 600) * 1000}); },
      remove:k => st.cache.delete(k)
    };
  }};
  const sheet = {
    getLastRow:() => st.reg.length,
    getRange:(r, c, nr, nc) => ({getValues:() => { st.regReads++; return Array.from({length:nr}, (_, i) => Array.from({length:nc}, (_, j) => { const v = (st.reg[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? "" : v; })); }})
  };
  const SpreadsheetApp = {openById:id => {
    st.regOpens++;
    if(st.regDown) throw new Error("Service Spreadsheets failed");
    if(id !== "reg1") throw new Error("No spreadsheet with that id.");
    return {getSheetByName:n => (n === "RepLinks" ? sheet : null)};
  }};
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a){ if(a.length === 0) super(st.now); else super(...a); }
    static now(){ return st.now; }
  }
  const log = (...a) => { st.logs.push(a.map(String).join(" ")); };
  const consoleFake = {log, info:log, warn:log, error:log};
  const names = ["Utilities", "PropertiesService", "CacheService", "SpreadsheetApp", "Date", "console", "Logger"];
  const api = new Function(...names, (block || BLOCK) + "\n;return {caller_, authWhy_, mintLink_, coachKey_, linkSecrets_, linkRegistry_, authDay_, authSetupNotes_, authFailCount_, AUTH};")
    (Utilities, PropertiesService, CacheService, SpreadsheetApp, FakeDate, consoleFake, {log});
  api.st = st;
  api.day = () => Math.floor(st.now / DAY);
  api.who = body => { const w = api.caller_(body); return w ? w.role + (w.repId ? ":" + w.repId : "") : "none:" + api.authWhy_(); };
  api.later = ms => { st.now += ms; };
  return api;
}

const cases = [
  ["the block is the pinned text (the same in all three scripts)", () => {
    assert.strictEqual(crypto.createHash("sha256").update(BLOCK).digest("hex"), BLOCK_SHA256);
  }],
  ["the signature matches a fixed vector: one message, one key, one answer everywhere", () => {
    assert.strictEqual(sig("sna-test-vector-secret-0000000000000000000000000", "r07", 3, 20500), "XoOpcbJyyXCKmO4MqoChUmFzk2pVSqjl");
    const w = world({props:{REP_LINK_SECRET:"sna-test-vector-secret-0000000000000000000000000"}, now:"2026-02-01T00:00:00Z",
                     reg:[["RepID", "Version", "Revoked"], ["r07", 3, ""]]});
    assert.strictEqual(w.who({rep:"r07", k:"3.20500.XoOpcbJyyXCKmO4MqoChUmFzk2pVSqjl"}), "rep:r07");
  }],
  ["a minted link verifies, says when it ends, and carries the token after # (never in the query)", () => {
    const w = world();
    const l = w.mintLink_("r01");
    assert.strictEqual(l.v, 1);
    assert.strictEqual(l.e, w.day() + 120);
    assert.strictEqual(l.url, "https://allinalan.github.io/sna-dashboard/?rep=r01#k=" + l.k);
    assert.ok(!/[?&]k=/.test(l.url));
    assert.strictEqual(w.who({rep:"r01", k:l.k}), "rep:r01");
  }],
  ["the coach key: right one passes, wrong or missing is refused and says which", () => {
    const w = world();
    assert.strictEqual(w.who({key:COACH}), "coach");
    assert.strictEqual(w.who({key:COACH + "x"}), "none:coach_key_invalid");
    assert.strictEqual(w.who({key:""}), "none:no_credential");
    assert.strictEqual(w.who({}), "none:no_credential");
    assert.strictEqual(w.who({key:12345}), "none:no_credential");
  }],
  ["a weak COACH_KEY turns coach access off instead of letting it in", () => {
    for(const weak of ["", "short-key", "aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "abababababababababababab"]){
      const w = world({props:{COACH_KEY:weak}});
      assert.strictEqual(w.coachKey_(), "");
      assert.strictEqual(w.who({key:weak || "x"}), "none:not_configured", JSON.stringify(weak));
    }
  }],
  ["a link is bound to its RepID: another mentee's token, or the RepID in another case, is refused", () => {
    const w = world();
    const e = w.day() + 10;
    assert.strictEqual(w.who({rep:"r02", k:tok("r01", 1, e)}), "none:link_invalid");
    assert.strictEqual(w.who({rep:"R01", k:tok("r01", 1, e)}), "none:link_invalid");
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, e)}), "rep:r01");
  }],
  ["changing the version or the end day inside a token breaks it", () => {
    const w = world();
    const e = w.day() + 10, good = tok("r01", 1, e), s = good.split(".")[2];
    assert.strictEqual(w.who({rep:"r01", k:"1." + (e + 50) + "." + s}), "none:link_invalid");
    assert.strictEqual(w.who({rep:"r01", k:"2." + e + "." + s}), "none:link_invalid");
    const flip = s.slice(0, 5) + (s[5] === "A" ? "B" : "A") + s.slice(6);
    assert.strictEqual(w.who({rep:"r01", k:"1." + e + "." + flip}), "none:link_invalid");
  }],
  ["malformed tokens are refused: v1 signatures, short, long, junk, missing", () => {
    const w = world();
    const v1 = b64u(crypto.createHmac("sha256", SECRET).update("rep:r01").digest()).slice(0, 32);
    for(const k of [v1, "1.20000.short", "1." + (w.day() + 5) + "." + "A".repeat(33), "0." + (w.day() + 5) + "." + "A".repeat(32), "x", "1.2.3"])
      assert.strictEqual(w.who({rep:"r01", k}), "none:link_invalid", k);
    assert.strictEqual(w.who({rep:"r01"}), "none:no_credential");
    assert.strictEqual(w.who({rep:"bad id!", k:tok("bad id!", 1, w.day() + 5)}), "none:link_invalid");
  }],
  ["a link signed with another secret is refused", () => {
    const w = world();
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 5, OTHER)}), "none:link_invalid");
  }],
  ["a link past its last day is refused as expired; the last day itself still works", () => {
    const w = world();
    const l = w.mintLink_("r01");
    w.later(120 * DAY);
    assert.strictEqual(w.who({rep:"r01", k:l.k}), "rep:r01");
    w.later(DAY);
    assert.strictEqual(w.who({rep:"r01", k:l.k}), "none:link_expired");
  }],
  ["a token claiming more than the policy's lifetime is refused even with a good signature", () => {
    const w = world();
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 400)}), "none:link_invalid");
  }],
  ["reissue: raising one mentee's version voids their older links and nobody else's", () => {
    const w = world();
    const old1 = w.mintLink_("r01").k, old2 = w.mintLink_("r02").k;
    w.st.reg.push(["r01", 2, ""]);
    w.later(61000);                                                     // the registry cache (60 s) has turned over
    assert.strictEqual(w.who({rep:"r01", k:old1}), "none:link_replaced");
    assert.strictEqual(w.who({rep:"r02", k:old2}), "rep:r02");
    const fresh = w.mintLink_("r01");
    assert.strictEqual(fresh.v, 2);
    assert.strictEqual(w.who({rep:"r01", k:fresh.k}), "rep:r01");
  }],
  ["revoke: Revoked=Y refuses every link of that mentee, and no new link is minted for them", () => {
    const w = world({reg:[["RepID", "Version", "Revoked"], ["r01", 1, "Y"], ["r03", 4, "no"]]});
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 5)}), "none:link_invalid");
    const l = w.mintLink_("r01");
    assert.strictEqual(l.revoked, true);
    assert.strictEqual(l.url, undefined);
    assert.strictEqual(w.who({rep:"r03", k:tok("r03", 4, w.day() + 5)}), "rep:r03");
  }],
  ["the registry is read at most once a minute (cached), and a change shows within the minute", () => {
    const w = world();
    const k = w.mintLink_("r01").k;
    w.who({rep:"r01", k}); w.who({rep:"r01", k}); w.who({rep:"r01", k});
    const reads = w.st.regReads;
    w.st.reg.push(["r01", 1, "Y"]);
    assert.strictEqual(w.who({rep:"r01", k}), "rep:r01");               // still inside the cached minute
    assert.strictEqual(w.st.regReads, reads);
    w.later(61000);
    assert.strictEqual(w.who({rep:"r01", k}), "none:link_invalid");
  }],
  ["no registry, an unreadable one, or one with the wrong header: no mentee verifies (fail closed)", () => {
    for(const set of [{props:{REP_LINK_REGISTRY_ID:""}}, {reg:[["Name", "Ver"]]}, {down:true}]){
      const w = world(set);
      if(set.down) w.st.regDown = true;
      assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 5)}), "none:not_configured", JSON.stringify(set));
      assert.strictEqual(w.mintLink_("r01"), null);
      assert.strictEqual(w.who({key:COACH}), "coach");                  // the coach is not tied to the registry
    }
  }],
  ["no secret or a short one: nothing verifies and nothing is minted", () => {
    for(const s of ["", "only-thirty-characters-long-xx"]){
      const w = world({props:{REP_LINK_SECRET:s}});
      assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 5, s || "x")}), "none:not_configured");
      assert.strictEqual(w.mintLink_("r01"), null);
    }
  }],
  ["rotation: the previous secret verifies through its last day, then stops; new links use the new one", () => {
    const w = world({props:{REP_LINK_SECRET:OTHER, REP_LINK_SECRET_PREV:SECRET, REP_LINK_SECRET_PREV_UNTIL:"2026-12-14"}});
    const old = tok("r01", 1, w.day() + 100, SECRET);
    assert.strictEqual(w.who({rep:"r01", k:old}), "rep:r01");
    assert.strictEqual(w.mintLink_("r01").k.split(".")[2], sig(OTHER, "r01", 1, w.day() + 120));
    w.st.now = Date.parse("2026-12-14T23:59:00Z");
    assert.strictEqual(w.who({rep:"r01", k:old}), "rep:r01");
    w.st.now = Date.parse("2026-12-15T00:01:00Z");
    assert.strictEqual(w.who({rep:"r01", k:old}), "none:link_invalid");
  }],
  ["a previous secret with no end date (or a bad one) is not honoured at all", () => {
    for(const until of [undefined, "", "soon", "2026/12/14"]){
      const props = {REP_LINK_SECRET:OTHER, REP_LINK_SECRET_PREV:SECRET};
      if(until !== undefined) props.REP_LINK_SECRET_PREV_UNTIL = until;
      const w = world({props});
      assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, w.day() + 5, SECRET)}), "none:link_invalid", String(until));
    }
  }],
  ["a genuine but expired or replaced link is not counted as a wrong guess", () => {
    const w = world({reg:[["RepID", "Version", "Revoked"], ["r01", 5, ""]]});
    for(let i = 1; i < 5; i++) for(let j = 0; j < 5; j++) w.who({rep:"r01", k:tok("r01", i, w.day() + j)});
    w.who({rep:"r01", k:tok("r01", 5, w.day() - 3)});
    assert.strictEqual(w.authFailCount_("rep"), 0);
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 5, w.day() + 5)}), "rep:r01");
  }],
  ["setup notes name the missing pieces, never a value", () => {
    const w = world({props:{COACH_KEY:"pw123", REP_LINK_SECRET:"", REP_LINK_REGISTRY_ID:""}});
    const notes = w.authSetupNotes_().join(" ");
    assert.ok(/COACH_KEY/.test(notes) && /REP_LINK_SECRET/.test(notes) && /REP_LINK_REGISTRY_ID/.test(notes));
    assert.ok(!notes.includes("pw123"));
    assert.deepStrictEqual(world().authSetupNotes_(), []);
  }],
];

/* ── the lockout fix (2026-11-30): wrong guesses never refuse a right credential ──
   Each case takes the world maker, so the mutation check after them can run the
   same cases against a block that still pauses, and expect every one to fail. */
const JUNK_KEY = i => "wrong-coach-key-" + i + "-" + "x".repeat(12);
const FORGED = (i, e) => "1." + e + "." + ("F" + i).padEnd(32, "Q");
const lockoutCases = [
  ["25 different wrong coach keys, then the right key is accepted at once (no pause, no wait)", mk => {
    const w = mk();
    for(let i = 0; i < 25; i++) assert.strictEqual(w.who({key:JUNK_KEY(i)}), "none:coach_key_invalid");
    assert.strictEqual(w.who({key:COACH}), "coach");
    assert.strictEqual(w.who({key:JUNK_KEY(99)}), "none:coach_key_invalid");     // and a wrong one is still just wrong
    assert.strictEqual(w.who({key:COACH}), "coach");
  }],
  ["200 sends of one stale key, then the right key works", mk => {
    const w = mk();
    for(let i = 0; i < 200; i++) w.who({key:"the-old-coach-key-from-last-month"});
    assert.strictEqual(w.who({key:COACH}), "coach");
  }],
  ["12 forged links for one RepID, then that mentee's right link works, and so does everyone else's", mk => {
    const w = mk();
    const e = w.day() + 5;
    for(let i = 0; i < 12; i++) assert.strictEqual(w.who({rep:"r01", k:FORGED(i, e)}), "none:link_invalid");
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, e)}), "rep:r01");
    assert.strictEqual(w.who({rep:"r02", k:tok("r02", 1, e)}), "rep:r02");
  }],
  ["a flood of junk (60 wrong keys, 60 forged links over 30 RepIDs) changes no right caller's answer", mk => {
    const w = mk();
    const e = w.day() + 5;
    for(let i = 0; i < 60; i++){ w.who({key:JUNK_KEY(i)}); w.who({rep:"r" + (i % 30), k:FORGED(i, e)}); }
    assert.strictEqual(w.who({key:COACH}), "coach");
    for(let i = 0; i < 30; i++) assert.strictEqual(w.who({rep:"r" + i, k:tok("r" + i, 1, e)}), "rep:r" + i);
  }],
];
for(const [name, fn] of lockoutCases) cases.push([name, () => fn(o => world(o))]);

cases.push(
  ["a wrong key, a forged, malformed or out-of-policy token never opens the registry sheet", () => {
    const w = world();
    const e = w.day() + 5;
    w.who({key:JUNK_KEY(1)});
    w.who({rep:"r01", k:FORGED(1, e)});
    w.who({rep:"r01", k:tok("r01", 1, e, OTHER)});                    // signed with another secret
    w.who({rep:"r01", k:"1.2.3"});
    w.who({rep:"bad id!", k:tok("r01", 1, e)});
    w.who({rep:"r01", k:tok("r01", 1, w.day() - 1)});                 // genuine but expired: refused before the registry too
    w.who({rep:"r01", k:tok("r01", 1, w.day() + 400)});               // genuine signature, lifetime past the policy
    assert.strictEqual(w.st.regOpens, 0);
    assert.strictEqual(w.st.regReads, 0);
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, e)}), "rep:r01");   // the right link is the first to read it
    assert.strictEqual(w.st.regOpens, 1);
  }],
  ["wrong guesses are counted per kind (telemetry), in three cache entries at most, whatever was sent", () => {
    const w = world();
    const e = w.day() + 5;
    for(let i = 0; i < 7; i++) w.who({key:JUNK_KEY(i)});
    for(let i = 0; i < 40; i++) w.who({rep:"r" + i, k:FORGED(i, e)});
    assert.strictEqual(w.authFailCount_("coach"), 7);
    assert.strictEqual(w.authFailCount_("rep"), 40);
    assert.ok([...w.st.cache.keys()].filter(k => /^authfail/.test(k)).length <= 3);
    w.who({key:COACH}); w.who({rep:"r01", k:tok("r01", 1, e)});
    assert.strictEqual(w.authFailCount_("coach"), 7);                 // a right credential counts nothing
    w.later(16 * 60000);
    assert.strictEqual(w.authFailCount_("coach"), 0);                 // gone AUTH.failWindowS after the last one
  }],
  ["reaching warnAt writes one line to the execution log, with nothing a caller sent in it", () => {
    const w = world();
    for(let i = 0; i < 45; i++) w.who({key:JUNK_KEY(i)});
    assert.strictEqual(w.st.logs.length, 1);
    assert.ok(/^SNA auth: 20 wrong coach credentials within 15 minutes/.test(w.st.logs[0]), w.st.logs[0]);
    assert.ok(!/wrong-coach-key|x{6}/.test(w.st.logs[0]));
  }],
  ["a cache that is down changes no answer (the checks decide; nothing is counted)", () => {
    const w = world();
    w.st.cacheDown = true;
    for(let i = 0; i < 30; i++) assert.strictEqual(w.who({key:JUNK_KEY(i)}), "none:coach_key_invalid");
    assert.strictEqual(w.who({key:COACH}), "coach");
    assert.strictEqual(w.authFailCount_("coach"), 0);
  }],
  ["no 'locked' anywhere: the block has no pause and no reason by that name", () => {
    assert.ok(!/locked/i.test(BLOCK.replace(/\/\*[\s\S]*?\*\//g, "")), "the code still says locked");
    assert.ok(!/authLocked_|failMax/.test(BLOCK));
  }],
  ["the block's only log line is the count warning: no credential, token, key or RepID can reach a log", () => {
    const code = BLOCK.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.ok(!/Logger\.log/.test(code));
    const calls = code.match(/console\.\w+\([\s\S]*?\);/g) || [];
    assert.strictEqual(calls.length, 1, calls.join(" | "));
    assert.ok(/^console\.warn\('SNA auth: ' \+ n \+ ' wrong ' \+ kind \+/.test(calls[0]), calls[0]);
    assert.ok(!/body|presented|\bk\b|key\b|secret|\bid\b/.test(calls[0].replace(/'[^']*'/g, "")), calls[0]);
  }],
  ["mutation: the same lockout cases FAIL against a block that still pauses after wrong guesses (the old behaviour)", () => {
    const coachPause = "if (typeof body.key === 'string' && body.key !== '' && sameText_(body.key, want)) return true;";
    const repPause = "var secrets = linkSecrets_();\n  if (!secrets.length) { AUTH_WHY = 'not_configured'; return ''; }\n  var good";
    assert.strictEqual(BLOCK.split(coachPause).length, 2);
    assert.strictEqual(BLOCK.split(repPause).length, 2);
    const paused = BLOCK
      .replace(coachPause, "if (authFailCount_('coach') >= 20) { AUTH_WHY = 'locked'; return false; }\n  " + coachPause)
      .replace(repPause, "if (authFailCount_('rep') >= 10) { AUTH_WHY = 'locked'; return ''; }\n  " + repPause);
    for(const [name, fn] of lockoutCases){
      let failedHere = false;
      try{ fn(o => world(o, paused)); }catch(e){ failedHere = true; }
      assert.ok(failedHere, "the lockout case passed against a pausing block: " + name);
    }
    assert.strictEqual(world({}, paused).who({key:COACH}), "coach");   // the mutant is otherwise a working block
  }]
);

let failed = 0;
for(const [name, fn] of cases){
  try{ fn(); }
  catch(e){ failed++; console.error("FAIL: " + name + "\n  " + (e && e.message)); }
}
if(failed){ console.error(`\n${failed} of ${cases.length} failing`); process.exit(1); }
console.log(`\nsna-auth (${path.basename(GS)}): all ${cases.length} passing`);
