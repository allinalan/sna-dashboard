// node tests/sna-auth.test.js   (sharpninja: node appsscript/tests/sna-auth.test.js)
// The SNA auth v2 block, run on its own under node. THIS FILE IS THE SAME TEXT in
// sna-dashboard, sna-master-hub and sharpninja: it finds whichever of the scripts
// sits next to it (and SNA-Money.gs, the fourth copy, where it is there too), pins
// the block's hash, a signature vector and a coach-key fingerprint vector (so the
// copies can't drift apart, and the guided script hashes keys the same way), and
// checks every rule the block makes: a key per coach (names, revoke, rotate, the
// old shared key until it is deleted, malformed or duplicate entries), the key
// strength floor, link versions, expiry, revocation, the rotation window,
// cross-mentee isolation, that a broken cache or registry fails closed, and (the
// lockout fix) that no amount of wrong guesses ever refuses a right credential,
// while a wrong one never reaches the registry sheet. A mutation check at the end
// runs the lockout cases against a block that still pauses and expects them to
// fail. Synthetic secrets, keys and RepIDs only.
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const blockOf = file => {
  const src = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  const found = src.match(/\/\*SNA_AUTH_BEGIN\*\/[\s\S]*?\/\*SNA_AUTH_END\*\//);
  return found ? found[0] : null;
};
const GS = ["../SNA-Skills-Sync.gs", "../SharpNinja-Hub-Sync.gs", "../SharpNinja-Setup.gs"]
  .map(p => path.join(__dirname, p)).find(p => fs.existsSync(p));
const BLOCK = blockOf(GS);
if(!BLOCK){ console.error("FAIL: no SNA_AUTH block in " + path.basename(GS)); process.exit(1); }
/* the other scripts in this repo that must carry the same block (SNA Money in sna-master-hub) */
const SIBLINGS = ["../SNA-Money.gs"].map(p => path.join(__dirname, p)).filter(p => fs.existsSync(p));
/* change the block in all four scripts (three repos), then this hash in all three tests */
const BLOCK_SHA256 = "bfc798f10df6ec09d6c4e989e0cedbc6cd0f0b20c82eb745f0bba2d8262c9bd4";

const COACH = "Zq8-tV3xR_mK2pL7wN4bY9c";               // 23 characters, invented: the old shared key
const SECRET = "sna-test-secret-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const OTHER = "sna-test-secret-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
const DAY = 86400000;
const b64u = buf => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/* the signature, computed here independently of the block */
const sig = (secret, id, v, e) => b64u(crypto.createHmac("sha256", secret).update("sna-link-v2|" + id + "|" + v + "|" + e).digest()).slice(0, 32);
const tok = (id, v, e, secret) => v + "." + e + "." + sig(secret || SECRET, id, v, e);
/* a coach key's fingerprint, computed here independently of the block */
const fp = key => crypto.createHash("sha256").update("sna-coach-key|" + key, "utf8").digest("hex");
/* invented per-coach keys, each 24 characters with 10+ different ones */
const ALAN = "aLn7-Qx2wE9rT4yU8iO3pZk1", BEN = "bEn5_Hj8kL2mN6bV9cX4zS7d", MAC = "mAc3-Pq6wR1tY5uI0oP8aS2d";
const ALL = () => JSON.stringify({Alan:fp(ALAN), "Alan:mac":fp(MAC), Ben:fp(BEN)});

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
  const api = new Function(...names, (block || BLOCK) + "\n;return {caller_, authWhy_, mintLink_, coachCreds_, coachHash_, strongKey_, signBy_, authStatus_, linkSecrets_, linkRegistry_, authDay_, authSetupNotes_, authFailCount_, AUTH};")
    (Utilities, PropertiesService, CacheService, SpreadsheetApp, FakeDate, consoleFake, {log});
  api.st = st;
  api.day = () => Math.floor(st.now / DAY);
  api.who = body => { const w = api.caller_(body); return w ? w.role + (w.repId ? ":" + w.repId : "") : "none:" + api.authWhy_(); };
  /* the coach's name and which key it was: "coach:Alan@Alan:mac"; the old shared key is "coach:@COACH_KEY" */
  api.whom = key => { const w = api.caller_({key}); return w ? w.role + ":" + w.coach + "@" + w.cred : "none:" + api.authWhy_(); };
  api.later = ms => { st.now += ms; };
  return api;
}

const cases = [
  ["the block is the pinned text (the same in all four scripts)", () => {
    assert.strictEqual(crypto.createHash("sha256").update(BLOCK).digest("hex"), BLOCK_SHA256);
    for(const s of SIBLINGS) assert.strictEqual(blockOf(s), BLOCK, path.basename(s) + " carries a different SNA_AUTH block");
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
      assert.strictEqual(w.coachCreds_().legacy.length, 0);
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

  /* ── a key per coach (2026-12-02) ── */
  ["a coach key's fingerprint matches a fixed vector (the guided script pins the same one)", () => {
    assert.strictEqual(fp("sna-test-coach-key-vector-0123456789"), "48f2b1946f7c5429aae0b3f5531e7ae9c977ebd2e5544ca56c6412ba57a8018c");
    assert.strictEqual(world().coachHash_("sna-test-coach-key-vector-0123456789"), "48f2b1946f7c5429aae0b3f5531e7ae9c977ebd2e5544ca56c6412ba57a8018c");
  }],
  ["each coach's own key is accepted under that coach's name; Alan:mac (the Mac jobs) signs as Alan", () => {
    const w = world({props:{COACH_KEY:"", COACH_KEYS:ALL()}});
    assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
    assert.strictEqual(w.whom(MAC), "coach:Alan@Alan:mac");
    assert.strictEqual(w.whom(ALAN + "x"), "none:coach_key_invalid");
    assert.strictEqual(w.whom(COACH), "none:coach_key_invalid");        // the old shared key, once it is deleted
  }],
  ["a label's name is title-cased, and a device after the colon never changes the name", () => {
    const w = world({props:{COACH_KEYS:JSON.stringify({BEN:fp(BEN), "alan:iPad7":fp(ALAN)})}});
    assert.strictEqual(w.whom(BEN), "coach:Ben@BEN");
    assert.strictEqual(w.whom(ALAN), "coach:Alan@alan:iPad7");
  }],
  ["revoke one coach (their entry taken out): refused on the very next call, everyone else unchanged", () => {
    const w = world({props:{COACH_KEYS:ALL()}});
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
    w.st.props.COACH_KEYS = JSON.stringify({Alan:fp(ALAN), "Alan:mac":fp(MAC)});
    assert.strictEqual(w.whom(BEN), "none:coach_key_invalid");
    assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    assert.strictEqual(w.whom(MAC), "coach:Alan@Alan:mac");
    assert.strictEqual(w.whom(COACH), "coach:@COACH_KEY");              // the old shared key is its own switch
  }],
  ["rotate one coach: the new key works at once, the old one is refused, nobody else's changes", () => {
    const BEN2 = "bEn9_Zz1kQ7mW3bR5cY8zT2f";
    const w = world({props:{COACH_KEYS:ALL()}});
    w.st.props.COACH_KEYS = JSON.stringify({Alan:fp(ALAN), "Alan:mac":fp(MAC), Ben:fp(BEN2)});
    assert.strictEqual(w.whom(BEN2), "coach:Ben@Ben");
    assert.strictEqual(w.whom(BEN), "none:coach_key_invalid");
    assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    assert.strictEqual(w.whom(MAC), "coach:Alan@Alan:mac");
  }],
  ["the old shared key keeps working, with no name, next to the named keys until it is deleted", () => {
    const w = world({props:{COACH_KEYS:ALL()}});
    assert.strictEqual(w.whom(COACH), "coach:@COACH_KEY");
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
    delete w.st.props.COACH_KEY;
    assert.strictEqual(w.whom(COACH), "none:coach_key_invalid");
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
  }],
  ["SNA Money's MONEY_KEY is an old shared key too (unnamed, the same floor)", () => {
    const w = world({props:{COACH_KEY:"", MONEY_KEY:COACH}});
    assert.strictEqual(w.whom(COACH), "coach:@MONEY_KEY");
    assert.strictEqual(world({props:{COACH_KEY:"", MONEY_KEY:"test-key"}}).whom("test-key"), "none:not_configured");
  }],
  ["a weak or overlong key is refused before any comparison, even when COACH_KEYS holds its fingerprint", () => {
    for(const weak of ["aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "abababababababababababab", "short-key-123", "Qw3-" + "x".repeat(200)]){
      const w = world({props:{COACH_KEYS:JSON.stringify({Ben:fp(weak), Alan:fp(ALAN)})}});
      assert.strictEqual(w.whom(weak), "none:coach_key_invalid", weak.slice(0, 20));
      assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    }
  }],
  ["COACH_KEYS that isn't a {label: fingerprint} object turns the named keys off, never the old shared key", () => {
    for(const bad of ["{not json", "[]", "null", "\"Alan\"", "42"]){
      const w = world({props:{COACH_KEYS:bad}});
      assert.strictEqual(w.whom(ALAN), "none:coach_key_invalid", bad);
      assert.strictEqual(w.whom(COACH), "coach:@COACH_KEY", bad);
      assert.ok(/COACH_KEYS/.test(w.authSetupNotes_().join(" ")), bad);
    }
    const off = world({props:{COACH_KEY:"", COACH_KEYS:"{not json"}});
    assert.strictEqual(off.whom(ALAN), "none:not_configured");             // nothing works: said as "not set up", not "wrong key"
  }],
  ["a bad entry is ignored on its own (label shape, a fingerprint that isn't 64 hex, a key pasted instead); the rest work", () => {
    const w = world({props:{COACH_KEYS:JSON.stringify({"Ben Smith":fp(BEN), "1Ben":fp(BEN), "Ben:":fp(BEN), "Ben:i-pad":fp(BEN),
                                                      Caro:BEN, Dee:fp(BEN).slice(1), Alan:fp(ALAN)})}});
    assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    assert.strictEqual(w.whom(BEN), "none:coach_key_invalid");
    const notes = w.authSetupNotes_().join(" ");
    assert.ok(/6 entries in COACH_KEYS/.test(notes), notes);
    assert.ok(!notes.includes(BEN) && !notes.includes(fp(BEN)) && !notes.includes(fp(ALAN)), "a note repeats a key or a fingerprint");
  }],
  ["at most 20 named keys are read; the 21st is ignored and said so", () => {
    const o = {};
    for(let i = 0; i < 21; i++) o["C" + i] = fp("cK" + i + "-Qx2wE9rT4yU8iO3pZk1");
    const w = world({props:{COACH_KEYS:JSON.stringify(o)}});
    assert.strictEqual(w.whom("cK19-Qx2wE9rT4yU8iO3pZk1"), "coach:C19@C19");
    assert.strictEqual(w.whom("cK20-Qx2wE9rT4yU8iO3pZk1"), "none:coach_key_invalid");
    assert.ok(/1 entry in COACH_KEYS/.test(w.authSetupNotes_().join(" ")));
  }],
  ["a fingerprint held twice names nobody: both entries are refused; one equal to the old shared key is refused, the old key stays unnamed", () => {
    const w = world({props:{COACH_KEYS:JSON.stringify({Alan:fp(ALAN), Ben:fp(ALAN), Caro:fp(COACH), Dee:fp(BEN)})}});
    assert.strictEqual(w.whom(ALAN), "none:coach_key_invalid");
    assert.strictEqual(w.whom(COACH), "coach:@COACH_KEY");
    assert.strictEqual(w.whom(BEN), "coach:Dee@Dee");
    const notes = w.authSetupNotes_().join(" ");
    assert.ok(/"Alan"/.test(notes) && /"Ben"/.test(notes) && /"Caro"/.test(notes) && !/"Dee"/.test(notes), notes);
  }],
  ["signBy_: a named key's write is signed with its name whatever the page sent; the old shared key keeps the page's; a mentee's is untouched", () => {
    const w = world({props:{COACH_KEYS:ALL()}});
    const sign = body => { w.signBy_(body, w.caller_(body)); return body.by; };
    assert.strictEqual(sign({key:BEN, by:"Alan"}), "Ben");
    assert.strictEqual(sign({key:BEN}), "Ben");
    assert.strictEqual(sign({key:MAC, by:"Ben"}), "Alan");
    assert.strictEqual(sign({key:COACH, by:"Alan"}), "Alan");
    assert.strictEqual(sign({key:COACH}), undefined);
    const l = w.mintLink_("r01");
    assert.strictEqual(sign({rep:"r01", k:l.k, by:"Ben"}), "Ben");
    assert.strictEqual(sign({key:"wrong-" + BEN, by:"Ben"}), "Ben");     // refused callers are refused elsewhere; nothing to sign
  }],
  ["authStatus_ names the keys and whose key the caller used, never a key; keysFp is the property's own fingerprint", () => {
    const w = world({props:{COACH_KEYS:ALL()}});
    const s = w.authStatus_(w.caller_({key:MAC}));
    assert.deepStrictEqual(s.you, {name:"Alan", key:"Alan:mac"});
    assert.deepStrictEqual(s.keys.map(k => k.label + "=" + k.name), ["Alan=Alan", "Alan:mac=Alan", "Ben=Ben"]);
    assert.strictEqual(s.keys[2].fp, fp(BEN));
    assert.deepStrictEqual(s.oldShared, ["COACH_KEY"]);
    assert.strictEqual(s.keysFp, fp(ALL()).slice(0, 16));
    assert.deepStrictEqual(s.problems, []);
    const text = JSON.stringify(s);
    for(const k of [ALAN, BEN, MAC, COACH]) assert.ok(!text.includes(k), "authStatus_ repeats a key");
    const old = w.authStatus_(w.caller_({key:COACH}));
    assert.deepStrictEqual(old.you, {name:"", key:"COACH_KEY"});
  }],
  ["no coach key at all (no COACH_KEYS, no old key): not_configured, and the notes say coach access is off", () => {
    const w = world({props:{COACH_KEY:""}});
    assert.strictEqual(w.whom(ALAN), "none:not_configured");
    assert.ok(/coach access is off/.test(w.authSetupNotes_().join(" ")));
    assert.deepStrictEqual(world({props:{COACH_KEY:"", COACH_KEYS:ALL()}}).authSetupNotes_(), []);
  }],
  ["named keys are not tied to the link registry, and a mentee link is not a coach key", () => {
    const w = world({props:{COACH_KEYS:ALL(), REP_LINK_REGISTRY_ID:""}});
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
    assert.strictEqual(w.st.regOpens, 0);
    const ok = world({props:{COACH_KEYS:ALL()}});
    assert.strictEqual(ok.whom(ok.mintLink_("r01").k), "none:coach_key_invalid");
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
  ["per-coach keys: 25 wrong keys and Ben's revoked one sent 30 times, then every coach's key is accepted at once", mk => {
    const w = mk({props:{COACH_KEYS:JSON.stringify({Alan:fp(ALAN), "Alan:mac":fp(MAC)})}});
    for(let i = 0; i < 25; i++) assert.strictEqual(w.whom(JUNK_KEY(i)), "none:coach_key_invalid");
    for(let i = 0; i < 30; i++) assert.strictEqual(w.whom(BEN), "none:coach_key_invalid");
    assert.strictEqual(w.whom(ALAN), "coach:Alan@Alan");
    assert.strictEqual(w.whom(MAC), "coach:Alan@Alan:mac");
    assert.strictEqual(w.whom(COACH), "coach:@COACH_KEY");
    w.st.props.COACH_KEYS = ALL();                                      // Ben's key put back: no memory of his refusals
    assert.strictEqual(w.whom(BEN), "coach:Ben@Ben");
    assert.strictEqual(w.st.regOpens, 0);                              // and no wrong key ever opened the registry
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
    const coachPause = "var hit = null;\n  if (strongKey_(key)) {";
    const repPause = "var secrets = linkSecrets_();\n  if (!secrets.length) { AUTH_WHY = 'not_configured'; return ''; }\n  var good";
    assert.strictEqual(BLOCK.split(coachPause).length, 2);
    assert.strictEqual(BLOCK.split(repPause).length, 2);
    const paused = BLOCK
      .replace(coachPause, "if (authFailCount_('coach') >= 20) { AUTH_WHY = 'locked'; return null; }\n  " + coachPause)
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
