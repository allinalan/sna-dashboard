// node tests/skills-sync.test.js
// SNA-Skills-Sync.gs — the skillset tracker's storage — run under node on
// in-memory fakes: the weekly versions, the patch merge, correcting a version
// in place (2026-10-06), the read-back every save answers with, and who may
// read or write what: coach key, signed rep links, coach-only fields (2026-11-30).
// The link rules themselves (versions, expiry, rotation, attempt limits) are
// tests/sna-auth.test.js; here they are checked where this script uses them.
"use strict";
const assert = require("assert");
const crypto = require("crypto");
const path = require("path");
const {makeGas, loadGs, addRegistry, repToken} = require("./gas-fakes.js");

const GS = path.join(__dirname, "..", "SNA-Skills-Sync.gs");
const DAY = 86400000;
/* synthetic secrets: the real ones live only in the script's Script Properties */
const COACH = "test-coach-key-not-real";
const SECRET = "test-rep-link-secret-0123456789abcdefghijklmnop";
/* the clock every token below is minted against: boot()'s default day */
const BOOT = "2026-09-01T17:00:00.000Z";
const DAY0 = Math.floor(Date.parse(BOOT) / DAY);
/* a personal link token (SNA auth v2): v.e.sig, computed here independently of the script */
const tok = (id, v, e, secret) => repToken(secret || SECRET, id, v || 1, e || DAY0 + 120);
const repAuth = id => ({rep:id, k:tok(id)});
/* a key per coach (2026-12-02): invented keys and their fingerprints in COACH_KEYS */
const fp = key => crypto.createHash("sha256").update("sna-coach-key|" + key, "utf8").digest("hex");
const BEN = "bEn5_Hj8kL2mN6bV9cX4zS7d", MAC = "mAc3-Pq6wR1tY5uI0oP8aS2d";
const KEYS = JSON.stringify({"Alan:mac":fp(MAC), Ben:fp(BEN)});

/* a fresh script on a fresh sheet, with the clock at `now` */
function boot(now, props, registry){
  const gas = makeGas({now: now || BOOT,
                       props: props || {COACH_KEY:COACH, REP_LINK_SECRET:SECRET}});
  if(registry !== false) addRegistry(gas, registry || []);
  const api = loadGs(GS, gas.globals);
  api.setup();
  const at = iso => { gas.state.now = iso; };
  /* the storage cases save as a coach; the access cases below say who they are */
  const save = (repId, extra) => api.post(Object.assign({key:COACH, action:"saveSkills", repId, by:"test"}, extra));
  const repSave = (repId, extra, auth) => api.post(Object.assign({action:"saveSkills", repId, by:"rep"}, auth || repAuth(repId), extra));
  const read = auth => api.post(Object.assign({action:"read"}, auth || {key:COACH}));
  const versions = repId => read({key:COACH, repId}).versions;
  return {gas, api, at, save, repSave, read, versions};
}

const cases = [
  ["every reply says what this deployment can do", () => {
    const {api, save, read} = boot();
    assert.strictEqual(api.get().api, 5);
    assert.strictEqual(read().api, 5);
    assert.strictEqual(save("r01", {self:{a:5}}).api, 5);
  }],

  ["the first rating opens a version that closes a week later", () => {
    const {save} = boot("2026-09-01T17:00:00.000Z");
    const j = save("r01", {self:{a:5}, newVersionId:"vFIRST", campaign:"Fall 2026"});
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.opened, true);
    assert.strictEqual(j.edited, false);
    assert.strictEqual(j.version.VersionID, "vFIRST");
    assert.strictEqual(j.version.ClosesAt, "2026-09-08T17:00:00.000Z");
    assert.deepStrictEqual(j.version.Self, {a:5});
  }],

  ["inside the week, saves merge into the open version: a patch, never a replacement", () => {
    const {at, save, versions} = boot();
    save("r01", {self:{a:5, b:7}, newVersionId:"v1"});
    at("2026-09-03T17:00:00.000Z");
    const j = save("r01", {self:{b:8}, coach:{a:3}, focus:["b", "a"], newVersionId:"vIGNORED"});
    assert.strictEqual(j.opened, false);
    assert.strictEqual(j.version.VersionID, "v1");
    assert.deepStrictEqual(j.version.Self, {a:5, b:8});
    assert.deepStrictEqual(j.version.Coach, {a:3});
    assert.deepStrictEqual(j.version.Focus, ["b", "a"]);
    assert.strictEqual(versions("r01").length, 1);
  }],

  ["a null clears a rating, and anything that isn't 1-10 is dropped", () => {
    const {save} = boot();
    save("r01", {self:{a:5, b:7, c:9}});
    const j = save("r01", {self:{a:null, b:11, c:"4", d:0, e:2.6}});
    assert.deepStrictEqual(j.version.Self, {c:4, e:3});
  }],

  ["after the week, the next rating opens a new version carrying everything forward", () => {
    const {at, save, versions} = boot("2026-09-01T17:00:00.000Z");
    save("r01", {self:{a:5, b:7}, coach:{a:4}, focus:["a"], newVersionId:"v1"});
    at("2026-09-09T17:00:00.000Z");
    const j = save("r01", {self:{b:8}, newVersionId:"v2"});
    assert.strictEqual(j.opened, true);
    assert.strictEqual(j.version.VersionID, "v2");
    assert.deepStrictEqual(j.version.Self, {a:5, b:8});
    assert.deepStrictEqual(j.version.Coach, {a:4});
    assert.deepStrictEqual(j.version.Focus, ["a"]);
    const all = versions("r01");
    assert.strictEqual(all.length, 2);
    assert.deepStrictEqual(all.find(v => v.VersionID === "v1").Self, {a:5, b:7});   // the old board is untouched
  }],

  ["a save that names a closed version corrects it in place and opens nothing", () => {
    const {at, save, versions} = boot("2026-09-01T17:00:00.000Z");
    save("r01", {self:{a:5, b:7}, newVersionId:"v1"});
    at("2026-09-09T17:00:00.000Z");
    save("r01", {self:{b:8}, newVersionId:"v2"});
    at("2026-10-06T19:30:00.000Z");
    const j = save("r01", {versionId:"v1", self:{a:3, b:null}, by:"Quinn Ardent"});
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.opened, false);
    assert.strictEqual(j.edited, true);
    assert.strictEqual(j.version.VersionID, "v1");
    assert.deepStrictEqual(j.version.Self, {a:3});
    assert.strictEqual(j.version.CreatedAt, "2026-09-01T17:00:00.000Z");            // its dates don't move
    assert.strictEqual(j.version.ClosesAt, "2026-09-08T17:00:00.000Z");
    assert.strictEqual(j.version.UpdatedAt, "2026-10-06T19:30:00.000Z");            // after ClosesAt = "edited"
    assert.strictEqual(j.version.UpdatedBy, "Quinn Ardent");
    const all = versions("r01");
    assert.strictEqual(all.length, 2);                                               // no third version
    assert.deepStrictEqual(all.find(v => v.VersionID === "v2").Self, {a:5, b:8});   // later boards keep what they carried
  }],

  ["a correction to a closed version does not roll the board over", () => {
    const {at, save, versions} = boot("2026-09-01T17:00:00.000Z");
    save("r01", {self:{a:5}, newVersionId:"v1"});
    at("2026-10-06T19:30:00.000Z");                     // v1 closed weeks ago and nothing is open
    const j = save("r01", {versionId:"v1", self:{a:6}});
    assert.strictEqual(j.version.VersionID, "v1");
    assert.strictEqual(versions("r01").length, 1);
  }],

  ["an unknown version id is refused: it never falls through to the open version", () => {
    const {save, versions} = boot();
    save("r01", {self:{a:5}, newVersionId:"v1"});
    const j = save("r01", {versionId:"vNOPE", self:{a:9}});
    assert.strictEqual(j.ok, false);
    assert.strictEqual(j.error, "version not found");
    assert.deepStrictEqual(versions("r01")[0].Self, {a:5});
  }],

  ["one mentee's version id can't be used to write on another's board", () => {
    const {save, versions} = boot();
    save("r01", {self:{a:5}, newVersionId:"v1"});
    save("r02", {self:{a:2}, newVersionId:"v9"});
    const j = save("r02", {versionId:"v1", self:{a:10}});
    assert.strictEqual(j.ok, false);
    assert.deepStrictEqual(versions("r01")[0].Self, {a:5});
    assert.deepStrictEqual(versions("r02")[0].Self, {a:2});
  }],

  ["the coach's column in a past version is corrected without touching the rep's", () => {
    const {at, save} = boot("2026-09-01T17:00:00.000Z");
    save("r01", {self:{a:5}, coach:{a:2}, newVersionId:"v1"});
    at("2026-09-20T17:00:00.000Z");
    const j = save("r01", {versionId:"v1", coach:{a:4}, by:"coach"});
    assert.deepStrictEqual(j.version.Self, {a:5});
    assert.deepStrictEqual(j.version.Coach, {a:4});
  }],

  ["the answer is the row read back from the sheet: a save the sheet didn't keep is an error", () => {
    const {gas, save, versions} = boot();
    save("r01", {self:{a:5}, newVersionId:"v1"});
    gas.state.dropWrites = true;
    const lost = save("r02", {self:{a:9}, newVersionId:"v2"});
    assert.strictEqual(lost.ok, false);
    assert.strictEqual(lost.error, "the sheet did not keep the save");
    const stale = save("r01", {self:{a:9}});            // the row exists, but the new number never landed
    assert.strictEqual(stale.ok, true);
    assert.deepStrictEqual(stale.version.Self, {a:5});   // the page compares this with what it sent and says so
    gas.state.dropWrites = false;
    assert.strictEqual(versions("r02").length, 0);
  }],

  ["ratings survive the sheet: maps are stored as plain text, never as numbers", () => {
    const {gas, save, versions} = boot();
    save("r01", {self:{a:5}, focus:["a"], newVersionId:"v1"});
    const sh = [...gas.state.spreadsheets.values()].map(ss => ss.getSheetByName("Skills")).find(Boolean);
    assert.strictEqual(sh.getRange(2, 6).getValue(), '{"a":5}');
    assert.deepStrictEqual(versions("r01")[0].Focus, ["a"]);
  }],

  ["a coach can ask for one mentee's versions or everyone's", () => {
    const {save, read} = boot();
    save("r01", {self:{a:5}});
    save("r02", {self:{a:6}});
    assert.deepStrictEqual(read({key:COACH, repId:"R01"}).versions.map(v => v.RepID), ["r01"]);
    assert.strictEqual(read().versions.length, 2);
  }],

  ["the catalog keeps a section's description (g.d) exactly as the coach wrote it", () => {
    const {api} = boot();
    const cat = [{k:"demos", n:"Demos", g:[{k:"selling-ultimates", n:"Selling Ultimates", d:"=Presenting the Ultimate \"first\"", s:[["demos.x", "X"]]}]}];
    assert.strictEqual(api.post({key:COACH, action:"seedCatalog", catalog:cat}).seeded, true);
    const got = api.get();
    assert.strictEqual(got.catalogRev, 1);
    assert.deepStrictEqual(got.catalog, cat);
    cat[0].g[0].d = "";                                  // cleared on purpose: stays cleared
    assert.strictEqual(api.post({key:COACH, action:"saveCatalog", catalog:cat, baseRev:1}).catalogRev, 2);
    assert.strictEqual(api.get().catalog[0].g[0].d, "");
    assert.strictEqual(api.post({key:COACH, action:"saveCatalog", catalog:cat, baseRev:1}).conflict, true);
  }],

  ["a busy lock is an error, not a silent drop", () => {
    const {gas, save} = boot();
    gas.state.lockBusy = true;
    const j = save("r01", {self:{a:5}});
    assert.strictEqual(j.ok, false);
    assert.ok(/Lock timeout/.test(j.error));
  }],

  /* ── who may do what (A2, 2026-11-30) ─────────────────────────────── */
  ["GET is the public catalog only: never a rating, whatever it is asked", () => {
    const {api, save} = boot();
    save("r01", {self:{a:5}, coach:{a:2}});
    for(const q of [{}, {rep:"r01"}, {token:"legacy-shared-word", rep:"r01"}, {key:COACH}]){
      const j = api.get(q);
      assert.strictEqual(j.ok, true);
      assert.strictEqual(j.versions, undefined);
      assert.ok(!JSON.stringify(j).includes('"Self"'));
    }
  }],

  ["the coach key is accepted; a wrong, missing, empty or non-string key is refused", () => {
    const {api, save, read} = boot();
    save("r01", {self:{a:5}});
    assert.strictEqual(read({key:COACH}).ok, true);
    for(const bad of [{key:"nope"}, {}, {key:""}, {key:12345}, {key:COACH + " "}]){
      const j = read(bad);
      assert.strictEqual(j.ok, false);
      assert.strictEqual(j.error, "unauthorized");
      assert.strictEqual(j.versions, undefined);
      assert.strictEqual(api.post(Object.assign({action:"saveSkills", repId:"r01", self:{a:9}}, bad)).error, "unauthorized");
    }
    assert.deepStrictEqual(read().versions[0].Self, {a:5});
  }],

  ["with no COACH_KEY in Script Properties nobody is a coach, not even with an empty key", () => {
    const {read, api} = boot(null, {REP_LINK_SECRET:SECRET});
    assert.strictEqual(read({key:""}).error, "unauthorized");
    assert.strictEqual(read({key:COACH}).error, "unauthorized");
    assert.strictEqual(api.post({key:"", action:"seedCatalog", catalog:[{k:"x"}]}).error, "unauthorized");
  }],

  ["the old shared token is no longer a credential: no read, no write", () => {
    const {api, versions} = boot();
    const legacy = {token:"legacy-shared-word"};
    assert.strictEqual(api.post(Object.assign({action:"read"}, legacy)).error, "unauthorized");
    assert.strictEqual(api.post(Object.assign({action:"saveSkills", repId:"r01", self:{a:5}}, legacy)).error, "unauthorized");
    assert.strictEqual(api.post(Object.assign({action:"saveCatalog", catalog:[{k:"x"}]}, legacy)).error, "unauthorized");
    assert.strictEqual(api.post(Object.assign({action:"seedCatalog", catalog:[{k:"x"}]}, legacy)).error, "unauthorized");
    assert.strictEqual(versions("r01").length, 0);
    assert.strictEqual(api.get().catalog, null);
  }],

  ["a rep with their signed link saves their own board, and the answer has no coach fields", () => {
    const {repSave, save, versions} = boot();
    save("r01", {coach:{a:2}, newVersionId:"v1", by:"Coach Sample"});
    const j = repSave("r01", {self:{a:7}, focus:["a"], by:"Quinn Ardent"});
    assert.strictEqual(j.ok, true);
    assert.deepStrictEqual(j.version.Self, {a:7});
    assert.deepStrictEqual(j.version.Focus, ["a"]);
    assert.strictEqual(j.version.Coach, undefined);
    assert.strictEqual(j.version.UpdatedBy, undefined);
    assert.deepStrictEqual(versions("r01")[0].Coach, {a:2});           // the coach's column is untouched
    assert.strictEqual(versions("r01")[0].UpdatedBy, "Quinn Ardent");
  }],

  ["a rep's link works without a body repId: the board is the one the link proves", () => {
    const {api, versions} = boot();
    const j = api.post(Object.assign({action:"saveSkills", self:{a:4}}, repAuth("r03")));
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.version.RepID, "r03");
    assert.strictEqual(versions("r03").length, 1);
  }],

  ["a rep can't write another rep's board: a different body repId is refused", () => {
    const {repSave, versions} = boot();
    const j = repSave("r02", {self:{a:9}}, repAuth("r01"));
    assert.strictEqual(j.ok, false);
    assert.strictEqual(j.error, "unauthorized");
    assert.strictEqual(versions("r01").length, 0);
    assert.strictEqual(versions("r02").length, 0);
  }],

  ["another rep's token, a tampered one, a short one or none at all is refused", () => {
    const {repSave, read, versions} = boot();
    const good = tok("r01"), s = good.split(".")[2];
    const flip = good.slice(0, good.length - 5) + (s[s.length - 5] === "A" ? "B" : "A") + good.slice(good.length - 4);
    for(const auth of [{rep:"r01", k:tok("r02")}, {rep:"r01", k:flip}, {rep:"r01", k:good.slice(0, 22)},
                       {rep:"r01", k:good + "x"}, {rep:"r01"}, {rep:"r01", k:""}, {rep:"R01", k:good},
                       {rep:"r01", k:tok("r01", 1, DAY0 + 120, "some-other-secret-0123456789abcdefghijklmnop")},
                       {rep:"r01", k:tok("r01", 2)}]){
      assert.strictEqual(repSave("r01", {self:{a:9}}, auth).error, "unauthorized", JSON.stringify(auth));
      assert.strictEqual(read(auth).error, "unauthorized");
    }
    assert.strictEqual(versions("r01").length, 0);
  }],

  ["every refusal says why in one word the page can act on, and nothing else", () => {
    const {repSave, read, api} = boot();
    assert.strictEqual(read({}).why, "no_credential");
    assert.strictEqual(read({key:"not-the-coach-key-at-all"}).why, "coach_key_invalid");
    assert.strictEqual(read({rep:"r01", k:"junk"}).why, "link_invalid");
    assert.strictEqual(repSave("r02", {self:{a:9}}, repAuth("r01")).why, "not_your_record");
    assert.strictEqual(api.post(Object.assign({action:"saveCatalog", catalog:[{k:"x"}]}, repAuth("r01"))).why, "coach_only");
    const j = read({rep:"r01", k:"junk"});
    assert.deepStrictEqual(Object.keys(j).sort(), ["api", "error", "ok", "why"]);
  }],

  ["an expired link is refused as expired; a replaced one as replaced", () => {
    const {at, read} = boot(null, null, [["r05", 3]]);
    assert.strictEqual(read({rep:"r05", k:tok("r05", 2)}).why, "link_replaced");
    assert.strictEqual(read({rep:"r05", k:tok("r05", 3)}).ok, true);
    at("2027-01-15T17:00:00.000Z");
    assert.strictEqual(read({rep:"r05", k:tok("r05", 3)}).why, "link_expired");
  }],

  ["a rep can't write the Coach column, even on their own board", () => {
    const {repSave, versions} = boot();
    const j = repSave("r01", {self:{a:5}, coach:{a:10}});
    assert.strictEqual(j.error, "unauthorized");
    assert.strictEqual(versions("r01").length, 0);
    assert.strictEqual(repSave("r01", {self:{a:5}, coach:{}}).ok, true);       // an empty patch is no coach rating
  }],

  ["a rep can correct their own closed version, and only their own", () => {
    const {at, repSave, save, versions} = boot("2026-09-01T17:00:00.000Z");
    repSave("r01", {self:{a:5}, newVersionId:"v1"});
    save("r02", {self:{a:2}, newVersionId:"v9"});
    at("2026-10-06T19:30:00.000Z");
    assert.strictEqual(repSave("r01", {versionId:"v1", self:{a:6}}).version.Self.a, 6);
    assert.strictEqual(repSave("r01", {versionId:"v9", self:{a:10}}).error, "version not found");
    assert.deepStrictEqual(versions("r02")[0].Self, {a:2});
  }],

  ["the catalog is coach-only to change: a rep's saveCatalog or seedCatalog is refused", () => {
    const {api} = boot();
    const cat = [{k:"demos", n:"Demos", g:[]}];
    assert.strictEqual(api.post(Object.assign({action:"seedCatalog", catalog:cat}, repAuth("r01"))).error, "unauthorized");
    assert.strictEqual(api.get().catalog, null);
    assert.strictEqual(api.post({key:COACH, action:"seedCatalog", catalog:cat}).seeded, true);
    const j = api.post(Object.assign({action:"saveCatalog", catalog:[{k:"hacked"}], baseRev:1}, repAuth("r01")));
    assert.strictEqual(j.error, "unauthorized");
    assert.deepStrictEqual(api.get().catalog, cat);
  }],

  ["a rep's read is their own versions with coach fields taken out; a coach's has everything", () => {
    const {save, repSave, read} = boot();
    save("r01", {self:{a:5}, coach:{a:2, b:9}, focus:["a"], by:"Coach Sample"});
    repSave("r01", {self:{b:4}});
    save("r02", {self:{a:6}, coach:{a:1}});
    const rep = read(repAuth("r01"));
    assert.strictEqual(rep.ok, true);
    assert.strictEqual(rep.role, "rep");
    assert.deepStrictEqual(rep.versions.map(v => v.RepID), ["r01"]);
    for(const v of rep.versions)
      assert.deepStrictEqual(Object.keys(v).sort(), ["Campaign", "ClosesAt", "CreatedAt", "Focus", "RepID", "Self", "UpdatedAt", "VersionID"]);
    assert.ok(!JSON.stringify(rep).includes("Coach"));
    assert.deepStrictEqual(rep.versions[0].Self, {a:5, b:4});
    assert.ok(Array.isArray(rep.catalog) || rep.catalog === null);
    const coach = read();
    assert.strictEqual(coach.role, "coach");
    assert.strictEqual(coach.versions.length, 2);
    assert.deepStrictEqual(coach.versions.find(v => v.RepID === "r01").Coach, {a:2, b:9});
    assert.strictEqual(coach.versions.find(v => v.RepID === "r01").UpdatedBy, "rep");
  }],

  ["repLinks is coach-only and hands out links whose token is the one the script checks", () => {
    const {api, save, read} = boot();
    save("r01", {self:{a:5}});
    save("r02", {self:{a:6}});
    assert.strictEqual(api.post(Object.assign({action:"repLinks"}, repAuth("r01"))).error, "unauthorized");
    assert.strictEqual(api.post({action:"repLinks"}).error, "unauthorized");
    const all = api.post({key:COACH, action:"repLinks"});
    assert.strictEqual(all.ok, true);
    assert.deepStrictEqual(all.links.map(l => l.repId), ["r01", "r02"]);
    const j = api.post({key:COACH, action:"repLinks", repIds:["r07", "bad id!", ""]});
    assert.deepStrictEqual(j.links.map(l => l.repId), ["r07"]);
    assert.deepStrictEqual(j.skipped, ["bad id!", ""]);
    const l = j.links[0];
    assert.strictEqual(l.k, tok("r07"));
    assert.strictEqual(l.url, "https://allinalan.github.io/sna-dashboard/?rep=r07#k=" + l.k);
    assert.ok(!/[?&]k=/.test(l.url));                                    // the token is never in the query string
    assert.strictEqual(read({rep:"r07", k:l.k}).ok, true);
  }],

  ["no REP_LINK_SECRET (or one too short), or no registry: no rep is verified and no link is minted", () => {
    for(const [props, registry] of [[{COACH_KEY:COACH}, null], [{COACH_KEY:COACH, REP_LINK_SECRET:"short"}, null],
                                    [{COACH_KEY:COACH, REP_LINK_SECRET:SECRET}, false]]){
      const {api, repSave} = boot(null, props, registry);
      assert.strictEqual(repSave("r01", {self:{a:5}}, {rep:"r01", k:tok("r01", 1, DAY0 + 120, props.REP_LINK_SECRET || "x")}).why, "not_configured");
      const j = api.post({key:COACH, action:"repLinks", repIds:["r01"]});
      assert.strictEqual(j.ok, false);
      assert.strictEqual(j.error, "not_configured");
      assert.ok(/REP_LINK_SECRET|REP_LINK_REGISTRY_ID/.test(j.why));
    }
  }],

  ["a revoked rep's link is refused even with a good signature, whatever the RepID's case in the registry", () => {
    const {repSave, versions} = boot(null, null, [["r09", 1, "Y"], ["R01", 1, "Y"]]);
    assert.strictEqual(repSave("r01", {self:{a:5}}).error, "unauthorized");
    assert.strictEqual(repSave("r02", {self:{a:5}}).ok, true);
    assert.strictEqual(versions("r01").length, 0);
  }],

  ["a weak COACH_KEY is no coach key at all", () => {
    const {api} = boot(null, {COACH_KEY:"sna2026", REP_LINK_SECRET:SECRET});
    const j = api.post({key:"sna2026", action:"read"});
    assert.strictEqual(j.error, "unauthorized");
    assert.strictEqual(j.why, "not_configured");
  }],

  ["a coach's own key: saves and the catalog are signed with its name, whatever the page sent", () => {
    const {save, read, gas, api} = boot(null, {COACH_KEY:COACH, COACH_KEYS:KEYS, REP_LINK_SECRET:SECRET});
    const j = save("r01", {key:BEN, self:{a:5}, by:"Alan"});
    assert.strictEqual(j.ok, true);
    assert.strictEqual(j.version.UpdatedBy, "Ben");
    assert.strictEqual(save("r01", {key:MAC, self:{a:6}, by:"Ben"}).version.UpdatedBy, "Alan");
    assert.strictEqual(save("r01", {key:COACH, self:{a:7}, by:"Caro"}).version.UpdatedBy, "Caro");   // the old shared key: the page's name, as before
    assert.strictEqual(read({key:BEN}).role, "coach");
    const c = api.post({key:BEN, action:"seedCatalog", catalog:[{g:"Calls", s:[{id:"a", n:"Dials"}]}]});
    assert.strictEqual(c.ok, true);
    const cat = api.post({key:BEN, action:"saveCatalog", catalog:[{g:"Calls", s:[]}], baseRev:1, by:"Alan"});
    assert.strictEqual(cat.ok, true);
    const tab = [...gas.state.spreadsheets.values()].map(x => x.getSheetByName("Catalog")).find(Boolean);
    assert.strictEqual(tab.getRange("B3").getValue(), "Ben");
  }],
  ["a rep's save is not signed with a coach name (the link proves the rep, not a coach)", () => {
    const {repSave} = boot(null, {COACH_KEYS:KEYS, REP_LINK_SECRET:SECRET});
    assert.strictEqual(repSave("r01", {self:{a:5}, by:"rep"}).ok, true);
  }],
  ["authStatus: a coach sees which coach keys this copy holds, by name and never a key; anyone else is refused", () => {
    const {api} = boot(null, {COACH_KEY:COACH, COACH_KEYS:KEYS, REP_LINK_SECRET:SECRET});
    const s = api.post({key:BEN, action:"authStatus"});
    assert.strictEqual(s.ok, true);
    assert.strictEqual(s.api, 5);
    assert.deepStrictEqual(s.you, {name:"Ben", key:"Ben"});
    assert.deepStrictEqual(s.keys.map(k => k.label), ["Alan:mac", "Ben"]);
    assert.deepStrictEqual(s.oldShared, ["COACH_KEY"]);
    assert.strictEqual(s.keysFp, fp(KEYS).slice(0, 16));
    assert.ok(!JSON.stringify(s).includes(BEN) && !JSON.stringify(s).includes(COACH));
    assert.deepStrictEqual(api.post({action:"authStatus"}), {ok:false, api:5, error:"unauthorized", why:"no_credential"});
    assert.strictEqual(api.post({key:"wrong-" + BEN, action:"authStatus"}).why, "coach_key_invalid");
    assert.strictEqual(api.post(Object.assign({action:"authStatus"}, repAuth("r01"))).why, "coach_only");
  }],
  ["Ben's entry taken out of COACH_KEYS: his key is refused on the next call; the others work", () => {
    const {api, gas, read} = boot(null, {COACH_KEYS:KEYS, REP_LINK_SECRET:SECRET});
    assert.strictEqual(read({key:BEN}).ok, true);
    gas.state.props.set("COACH_KEYS", JSON.stringify({"Alan:mac":fp(MAC)}));
    assert.strictEqual(read({key:BEN}).why, "coach_key_invalid");
    assert.strictEqual(read({key:MAC}).ok, true);
    assert.strictEqual(api.post({key:BEN, action:"saveSkills", repId:"r01", self:{a:1}}).error, "unauthorized");
  }],
  ["an unknown action or a body that isn't JSON is an error, not a crash", () => {
    const {api} = boot();
    assert.strictEqual(api.post({key:COACH, action:"dropEverything"}).error, "unknown action");
    const raw = JSON.parse(api.doPost({postData:{contents:"not json"}}).getContent());
    assert.strictEqual(raw.ok, false);
  }],
];

let failed = 0;
for(const [name, fn] of cases){
  try{ fn(); }
  catch(e){ failed++; console.error("FAIL: " + name + "\n  " + (e && e.message)); }
}
if(failed){ console.error(`\n${failed} of ${cases.length} failing`); process.exit(1); }
console.log(`\nall ${cases.length} passing`);
