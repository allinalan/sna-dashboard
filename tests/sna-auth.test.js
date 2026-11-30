// node tests/sna-auth.test.js   (sharpninja: node appsscript/tests/sna-auth.test.js)
// The SNA auth v2 block, run on its own under node. THIS FILE IS THE SAME TEXT in
// sna-dashboard, sna-master-hub and sharpninja: it finds whichever of the three
// scripts sits next to it, pins the block's hash and a signature vector (so the
// three copies can't drift apart), and checks every rule the block makes:
// coach key strength and pauses, link versions, expiry, revocation, the
// rotation window, cross-mentee isolation, and that a broken cache or registry
// fails closed. Synthetic secrets and RepIDs only.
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
const BLOCK_SHA256 = "ed9e8691c85576bc257ebd76959b78221d0ba6dec453e0414a546e4d47e5366f";

const COACH = "Zq8-tV3xR_mK2pL7wN4bY9c";               // 23 characters, invented
const SECRET = "sna-test-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER = "sna-test-secret-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const DAY = 86400000;
const b64u = buf => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/* the signature, computed here independently of the block */
const sig = (secret, id, v, e) => b64u(crypto.createHmac("sha256", secret).update("sna-link-v2|" + id + "|" + v + "|" + e).digest()).slice(0, 32);
const tok = (id, v, e, secret) => v + "." + e + "." + sig(secret || SECRET, id, v, e);

/* fakes: Script Properties, a script cache with expiry, one registry sheet, the
   slice of Utilities the block uses, and a clock */
function world(opts){
  const o = opts || {};
  const st = {now:Date.parse(o.now || "2026-11-30T18:00:00Z"), props:Object.assign({COACH_KEY:COACH, REP_LINK_SECRET:SECRET, REP_LINK_REGISTRY_ID:"reg1"}, o.props || {}),
              cache:new Map(), cacheDown:false, reg:o.reg || [["RepID", "Version", "Revoked", "UpdatedAt", "UpdatedBy", "Note"]], regReads:0, regDown:false};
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
    if(st.regDown) throw new Error("Service Spreadsheets failed");
    if(id !== "reg1") throw new Error("No spreadsheet with that id.");
    return {getSheetByName:n => (n === "RepLinks" ? sheet : null)};
  }};
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a){ if(a.length === 0) super(st.now); else super(...a); }
    static now(){ return st.now; }
  }
  const names = ["Utilities", "PropertiesService", "CacheService", "SpreadsheetApp", "Date"];
  const api = new Function(...names, BLOCK + "\n;return {caller_, authWhy_, mintLink_, coachKey_, linkSecrets_, linkRegistry_, authDay_, authSetupNotes_, AUTH};")
    (Utilities, PropertiesService, CacheService, SpreadsheetApp, FakeDate);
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
  ["20 different wrong coach keys pause coach access for everyone for 15 minutes, then it comes back", () => {
    const w = world();
    for(let i = 0; i < 20; i++) w.who({key:"wrong-key-number-" + i + "-xxxxxx"});
    assert.strictEqual(w.who({key:COACH}), "none:locked");
    w.later(16 * 60000);
    assert.strictEqual(w.who({key:COACH}), "coach");
  }],
  ["one stale key sent again and again is one failure, not a lockout", () => {
    const w = world();
    for(let i = 0; i < 200; i++) w.who({key:"the-old-coach-key-from-last-month"});
    assert.strictEqual(w.who({key:COACH}), "coach");
  }],
  ["a cache that is down never locks anyone out (the key check still decides)", () => {
    const w = world();
    w.st.cacheDown = true;
    for(let i = 0; i < 30; i++) w.who({key:"wrong-" + i + "-xxxxxxxxxxxxxxxxxx"});
    assert.strictEqual(w.who({key:COACH}), "coach");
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
  ["10 different bad links for one RepID pause that RepID only, and say so", () => {
    const w = world();
    const e = w.day() + 5;
    for(let i = 0; i < 10; i++) w.who({rep:"r01", k:"1." + e + "." + ("A" + i).padEnd(32, "Q")});
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, e)}), "none:locked");
    assert.strictEqual(w.who({rep:"r02", k:tok("r02", 1, e)}), "rep:r02");
    w.later(16 * 60000);
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 1, e)}), "rep:r01");
  }],
  ["a genuine but expired or replaced link is not counted as an attack", () => {
    const w = world({reg:[["RepID", "Version", "Revoked"], ["r01", 5, ""]]});
    for(let i = 1; i < 5; i++) for(let j = 0; j < 5; j++) w.who({rep:"r01", k:tok("r01", i, w.day() + j)});
    assert.strictEqual(w.who({rep:"r01", k:tok("r01", 5, w.day() + 5)}), "rep:r01");
  }],
  ["setup notes name the missing pieces, never a value", () => {
    const w = world({props:{COACH_KEY:"pw123", REP_LINK_SECRET:"", REP_LINK_REGISTRY_ID:""}});
    const notes = w.authSetupNotes_().join(" ");
    assert.ok(/COACH_KEY/.test(notes) && /REP_LINK_SECRET/.test(notes) && /REP_LINK_REGISTRY_ID/.test(notes));
    assert.ok(!notes.includes("pw123"));
    assert.deepStrictEqual(world().authSetupNotes_(), []);
  }],
  ["nothing in the block writes a log", () => {
    assert.ok(!/Logger\.log|console\.(log|warn|error|info)/.test(BLOCK));
  }],
];

let failed = 0;
for(const [name, fn] of cases){
  try{ fn(); }
  catch(e){ failed++; console.error("FAIL: " + name + "\n  " + (e && e.message)); }
}
if(failed){ console.error(`\n${failed} of ${cases.length} failing`); process.exit(1); }
console.log(`\nsna-auth (${path.basename(GS)}): all ${cases.length} passing`);
