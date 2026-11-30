/**
 * Sharp Ninja Academy — Skillset tracker storage
 * ─────────────────────────────────────────────────────────────────────────
 * Holds every mentee's 1–10 ratings (and their coach's read) for the skills on
 * the Skillset tab of https://allinalan.github.io/sna-dashboard/, plus the
 * skill catalog itself so coaches can add, rename and retire skills without a
 * code change.
 *
 * It is deliberately its OWN script and its OWN spreadsheet, separate from the
 * performance sheet and from the hub's data: a rep tapping numbers on their
 * phone can never touch the sheet the whole academy's sales run on.
 *
 * RATINGS ARE VERSIONED, NEVER OVERWRITTEN (Ben, 2026-09-21). Each rep's board
 * is a series of dated versions. A version stays editable for a week; the first
 * edit after that opens a new one carrying every rating forward. The ROLLOVER
 * IS DECIDED HERE, not in the browser, so forty devices with forty slightly
 * wrong clocks can't disagree about which version an edit belongs to.
 *
 * SETUP — about three minutes, once:
 *   1. script.google.com  ▸  New project  ▸  paste this whole file over
 *      whatever is there  ▸  name it "SNA Skills Sync".
 *   2. SAVE FIRST (disk icon, or Cmd/Ctrl+S). The toolbar's function dropdown
 *      only lists what is in the SAVED file, so until you save it still says
 *      "myFunction" and there is no setup to pick — which looks exactly like
 *      this step is missing. Then pick  setup  in that dropdown  ▸  ▷ Run.
 *      Google warns "Google hasn't verified this app" — expected for a script
 *      you wrote yourself this morning. Review permissions ▸ your account ▸
 *      Advanced (bottom left) ▸ "Go to SNA Skills Sync (unsafe)" ▸ Allow.
 *      It only ever touches the spreadsheet it creates itself.
 *      The Execution log then prints the new sheet's URL.
 *   3. Deploy ▸ New deployment ▸ type "Web app"
 *        Execute as:      Me
 *        Who has access:  Anyone
 *      ▸ Deploy ▸ copy the /exec URL.
 *   4. Paste that URL into  CONFIG.SKILLS_URL  in index.html and push.
 *      Until you do, the tracker still works — it just keeps each rating in
 *      the browser that made it, and says so on the page.
 *
 * A VERSION CAN BE CORRECTED IN PLACE (Alan, 2026-10-06). A save that names a
 * versionId is merged into that version, open or closed, and never opens a new
 * one. That is how a rep fixes a number they got wrong last month without
 * inventing a version for it. The row's UpdatedAt then falls after its
 * ClosesAt, which is what the board reads as "edited".
 *
 * EVERY SAVE IS READ BACK. After the write the row is fetched from the sheet
 * again and THAT is what the page gets, so "Saved" on the board means the
 * sheet holds it, not that the script meant to write it.
 *
 * WHO MAY DO WHAT IS DECIDED HERE, not by the page (2026-11-30). This file
 * and the page are public, so nothing in them can be a secret. Two Script
 * Properties hold the secrets (Project Settings ▸ Script properties):
 *   COACH_KEY        the coach key: the same value the hub keeps in the
 *                    coach's browser (and the Money script keeps as MONEY_KEY).
 *   REP_LINK_SECRET  32+ random characters that sign every rep's personal
 *                    link. The SAME value goes into the hub sync script, so
 *                    one link works on both. Changing it voids every link.
 *   REP_LINKS_REVOKED  (optional) comma-separated RepIDs whose links are
 *                    refused even with a good signature.
 * A coach sends the coach key in the POST body. A rep's link is
 * ?rep=<RepID>&k=<sig>, where sig = HMAC-SHA256(REP_LINK_SECRET, "rep:"+RepID)
 * in base64url, first 32 characters; the page sends rep and k in the POST
 * body. A rep may only write their own board, never the Coach column, and
 * never sees the Coach column or who last saved. Missing or wrong: the answer
 * is {ok:false, error:"unauthorized"} and nothing is written. The old shared
 * word is no longer read at all. GET serves the skill catalog and nothing
 * else: that list is the same for everyone and is public by design.
 *
 * If you ever change this file, you must Deploy ▸ Manage deployments ▸ edit ▸
 * New version, or the web app keeps serving the old code.
 */

// What this deployment can do, sent with every reply so the page never offers
// something the deployed copy would get wrong. 2 = saveSkills takes versionId
// (correct a version in place) and answers with the row as read back. 3 =
// reads are POST {action:'read'} with a coach key or a signed rep link, and
// GET serves the catalog only. A copy from before 2026-10-06 sends no api at
// all, and the page hides the Edit button until it sees a 2.
var API = 3;

var COACH_KEY_PROP = 'COACH_KEY';
var REP_SECRET_PROP = 'REP_LINK_SECRET';
var REP_REVOKED_PROP = 'REP_LINKS_REVOKED';
var SIG_LEN = 32;            // base64url characters of the HMAC kept in a link (192 bits)
var MIN_SECRET = 32;         // a shorter REP_LINK_SECRET signs and verifies nothing
var REP_ID_RE = /^[A-Za-z0-9_.-]{1,40}$/;
var DASHBOARD_URL = 'https://allinalan.github.io/sna-dashboard/';
/* The only fields of a version a rep's page is ever sent. Coach (the coach's
   ratings) and UpdatedBy (which can name the coach) stay with the coaches. */
var REP_FIELDS = ['RepID', 'VersionID', 'CreatedAt', 'ClosesAt', 'Campaign', 'Self', 'Focus', 'UpdatedAt'];

var PROP_SHEET = 'SKILLS_SHEET_ID';
var TAB = 'Skills';
var CAT_TAB = 'Catalog';
var HEAD = ['RepID', 'VersionID', 'CreatedAt', 'ClosesAt', 'Campaign',
            'Self', 'Coach', 'Focus', 'UpdatedAt', 'UpdatedBy'];
var DEFAULT_WINDOW_DAYS = 7;
var CHUNK = 40000;          // a cell holds ~50k chars; leave headroom
var CHUNK_MARK = '~';

/* ── one-time setup ─────────────────────────────────────────────────── */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(PROP_SHEET);
  var ss;
  if (id) {
    ss = SpreadsheetApp.openById(id);
    Logger.log('Already set up. Reusing: ' + ss.getUrl());
  } else {
    ss = SpreadsheetApp.create('SNA Skills Data');
    props.setProperty(PROP_SHEET, ss.getId());
    Logger.log('Created: ' + ss.getUrl());
  }

  var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
  if (!sh.getRange('A1').getValue()) {
    sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 90);
    sh.setColumnWidth(2, 140);
  }
  // F–H hold JSON. Plain text, or Sheets decides a map that starts with a
  // digit is a number and quietly eats it — the bite the hub's sync took
  // twice. Safe to re-run.
  sh.getRange(1, 6, sh.getMaxRows(), 3).setNumberFormat('@');

  var cat = ss.getSheetByName(CAT_TAB) || ss.insertSheet(CAT_TAB);
  if (!cat.getRange('A1').getValue()) {
    cat.getRange('A1:B4').setValues([['rev', 0], ['updated', ''], ['by', ''], ['json', '']]);
    cat.getRange('A1:A4').setFontWeight('bold');
    cat.setColumnWidth(1, 90);
  }
  cat.getRange(4, 2, cat.getMaxRows() - 3, 1).setNumberFormat('@');

  Logger.log('Tabs "' + TAB + '" and "' + CAT_TAB + '" ready.');
  Logger.log('NEXT: Deploy > New deployment > Web app > Execute as Me, Access Anyone.');
  Logger.log('THEN: paste the /exec URL into CONFIG.SKILLS_URL in index.html.');
  var props2 = PropertiesService.getScriptProperties();
  if (!props2.getProperty(COACH_KEY_PROP) || !repSecret_())
    Logger.log('AND: Project Settings > Script properties: set ' + COACH_KEY_PROP + ' and ' + REP_SECRET_PROP +
               ' (32+ characters). Until both are set every read and write is refused.');
  return ss.getUrl();
}

function book_() {
  var id = PropertiesService.getScriptProperties().getProperty(PROP_SHEET);
  if (!id) throw new Error('Run setup() first');
  return SpreadsheetApp.openById(id);
}
function sheet_() {
  var sh = book_().getSheetByName(TAB);
  if (!sh) throw new Error('Tab "' + TAB + '" is missing — run setup() again');
  return sh;
}
function catSheet_() {
  var sh = book_().getSheetByName(CAT_TAB);
  if (!sh) throw new Error('Tab "' + CAT_TAB + '" is missing — run setup() again');
  return sh;
}

/* ── read ───────────────────────────────────────────────────────────────
   GET                          the catalog, for anyone (it is the same list
                                for every mentee). No ratings, ever.
   POST {action:'read', key}    every version of everyone (the team board)
   POST {action:'read', rep, k} that mentee's own versions, coach fields
                                taken out (what a rep's page asks for)
   Both POST answers also carry the catalog. */
function doGet(e) {
  try {
    var cat = readCatalog_();
    return json_({ ok: true, api: API, catalog: cat.catalog, catalogRev: cat.rev });
  } catch (err) {
    return json_({ ok: false, api: API, error: String(err) });
  }
}

/* ── write (and the signed reads) ───────────────────────────────────── */
function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
    if (!body || typeof body !== 'object') throw new Error('body must be a JSON object');
  } catch (err) {
    return json_({ ok: false, api: API, error: String(err) });
  }
  var who;
  try { who = caller_(body); } catch (err) { return json_({ ok: false, api: API, error: String(err) }); }

  if (body.action === 'read') {
    if (!who) return denied_('a coach key or a signed rep link is required');
    try { return read_(who, body); } catch (err) { return json_({ ok: false, api: API, error: String(err) }); }
  }
  if (body.action === 'repLinks') {
    if (!who || who.role !== 'coach') return denied_('coach key required');
    try { return repLinks_(body); } catch (err) { return json_({ ok: false, api: API, error: String(err) }); }
  }
  if (body.action !== 'saveSkills' && body.action !== 'saveCatalog' && body.action !== 'seedCatalog')
    return json_({ ok: false, api: API, error: 'unknown action' });
  if (!who) return denied_('a coach key or a signed rep link is required');
  if (body.action !== 'saveSkills' && who.role !== 'coach') return denied_('coach key required');
  if (who.role === 'rep') {
    if (body.repId !== undefined && body.repId !== null && String(body.repId).trim() !== who.repId)
      return denied_('this link can only save its own board');
    if (hasKeys_(body.coach)) return denied_('coach ratings are coach-only');
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    if (body.action === 'saveSkills')  return saveSkills_(body, who);
    if (body.action === 'saveCatalog') return saveCatalog_(body);
    return seedCatalog_(body);
  } catch (err) {
    return json_({ ok: false, api: API, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function read_(who, body) {
  var rows = readAll_();
  if (who.role === 'rep') {
    rows = rows.filter(function (r) { return String(r.RepID) === who.repId; }).map(repView_);
  } else {
    var want = String(body.repId || '').trim().toLowerCase();       // optional: one mentee
    if (want) rows = rows.filter(function (r) { return String(r.RepID).toLowerCase() === want; });
  }
  var cat = readCatalog_();
  return json_({ ok: true, api: API, role: who.role, versions: rows, catalog: cat.catalog, catalogRev: cat.rev });
}

/* { key, action:'repLinks', repIds?:[...] } → a signed personal link per rep,
   for Alan or the hub to send. No repIds = every RepID with a row here. */
function repLinks_(body) {
  if (!repSecret_()) return json_({ ok: false, api: API, error: REP_SECRET_PROP + ' is not set in Script Properties (32+ characters)' });
  var ids = (body.repIds instanceof Array) ? body.repIds : null;
  if (!ids) {
    var seen = {};
    ids = [];
    readAll_().forEach(function (r) { if (!seen[r.RepID]) { seen[r.RepID] = true; ids.push(r.RepID); } });
  }
  var links = [], skipped = [];
  for (var i = 0; i < ids.length && i < 500; i++) {
    var id = String(ids[i] == null ? '' : ids[i]).trim();
    if (!REP_ID_RE.test(id)) { skipped.push(id.slice(0, 40)); continue; }
    var k = repSig_(id);
    links.push({ repId: id, k: k, url: DASHBOARD_URL + '?rep=' + encodeURIComponent(id) + '&k=' + k,
                 revoked: revoked_(id) });
  }
  return json_({ ok: true, api: API, links: links, skipped: skipped });
}

/* ── who is calling ───────────────────────────────────────────────────── */
function caller_(body) {
  if (isCoach_(body)) return { role: 'coach' };
  var rep = verifiedRep_(body);
  return rep ? { role: 'rep', repId: rep } : null;
}
function isCoach_(body) {
  var want = PropertiesService.getScriptProperties().getProperty(COACH_KEY_PROP) || '';
  return want !== '' && typeof body.key === 'string' && body.key !== '' && sameText_(body.key, want);
}
/* the RepID a (rep, k) pair proves, or '' */
function verifiedRep_(body) {
  if (typeof body.rep !== 'string' || typeof body.k !== 'string') return '';
  var id = body.rep.trim(), k = body.k.trim();
  if (!REP_ID_RE.test(id) || k.length !== SIG_LEN || revoked_(id)) return '';
  var want = repSig_(id);
  return want && sameText_(k, want) ? id : '';
}
function repSecret_() {
  var s = PropertiesService.getScriptProperties().getProperty(REP_SECRET_PROP) || '';
  return s.length >= MIN_SECRET ? s : '';
}
function repSig_(repId) {
  var secret = repSecret_();
  if (!secret) return '';
  var mac = Utilities.computeHmacSha256Signature('rep:' + repId, secret, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(mac).replace(/=+$/, '').slice(0, SIG_LEN);
}
function revoked_(repId) {
  var list = String(PropertiesService.getScriptProperties().getProperty(REP_REVOKED_PROP) || '');
  return list.split(',').some(function (x) { return x.trim() !== '' && x.trim().toLowerCase() === repId.toLowerCase(); });
}
/* compares two strings in time that doesn't depend on where they differ:
   both are hashed first, so the loop always runs over 32 bytes */
function sameText_(a, b) {
  var x = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(a), Utilities.Charset.UTF_8);
  var y = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(b), Utilities.Charset.UTF_8);
  var diff = x.length ^ y.length;
  for (var i = 0; i < x.length && i < y.length; i++) diff |= (x[i] ^ y[i]);
  return diff === 0;
}
function denied_(why) { return json_({ ok: false, api: API, error: 'unauthorized', why: why }); }
function hasKeys_(o) {
  if (!o || typeof o !== 'object') return false;
  for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) return true;
  return false;
}
/* a version as a rep's page may see it: REP_FIELDS and nothing else */
function repView_(v) {
  var o = {};
  for (var i = 0; i < REP_FIELDS.length; i++) if (v && v[REP_FIELDS[i]] !== undefined) o[REP_FIELDS[i]] = v[REP_FIELDS[i]];
  return o;
}

/* { key | rep+k, action:'saveSkills', repId, self:{id:1..10|null}, coach:{…},
     focus:[id] | null, campaign, windowDays, by, versionId? }

   A rep's save is on the RepID their link proves (doPost has already refused
   a different repId or any coach rating), and the answer leaves out the coach
   fields. A coach's save names any repId.

   versionId, when present, names the version to correct IN PLACE. It must be
   one of this mentee's, or the save is refused: a wrong id never falls through
   to the open version, because a correction that lands on the wrong board is
   worse than one that doesn't land.

   self/coach are PATCHES, not replacements: only the skills that changed come
   up the wire and they are merged into whatever the open version holds. A rep
   rating themselves while their coach rates them therefore can't wipe the
   coach's column, and neither can wipe a skill they didn't touch. A null value
   clears one. focus, when present, replaces the list outright — it is five
   items and the ORDER IS THE RANK, so it always travels whole. */
function saveSkills_(body, who) {
  var repId = who.role === 'rep' ? who.repId : String(body.repId || '').trim();
  if (!repId) return json_({ ok: false, error: 'repId is required' });

  var windowDays = Math.min(90, Math.max(1, Number(body.windowDays) || DEFAULT_WINDOW_DAYS));
  var sh = sheet_();
  var all = readAll_().filter(function (r) { return String(r.RepID) === repId; });
  all.sort(function (a, b) { return new Date(a.CreatedAt) - new Date(b.CreatedAt); });

  var now = new Date();
  var last = all.length ? all[all.length - 1] : null;
  var isOpen = last && now.getTime() < new Date(last.ClosesAt).getTime();
  var target = String(body.versionId || '').trim();
  var ver, rowAt, opened = false;

  if (target) {
    ver = null;
    for (var i = 0; i < all.length; i++) if (all[i].VersionID === target) ver = all[i];
    rowAt = ver ? findRow_(sh, repId, target) : 0;
    if (!ver || !rowAt) return json_({ ok: false, api: API, error: 'version not found' });
  } else if (isOpen) {
    ver = last;
    rowAt = findRow_(sh, repId, ver.VersionID);
  } else {
    opened = true;
    // a new dated version, carrying every rating forward — nothing resets
    ver = {
      RepID: repId,
      // the browser proposes the id so both sides name the same version; it is
      // only ever taken when a new version is actually being opened, so two
      // devices rolling over at once still end up in one version
      VersionID: String(body.newVersionId || ('v' + now.getTime())).slice(0, 40),
      CreatedAt: now.toISOString(),
      ClosesAt: new Date(now.getTime() + windowDays * 86400000).toISOString(),
      Campaign: String(body.campaign || (last && last.Campaign) || ''),
      Self: last ? cloneMap_(last.Self) : {},
      Coach: last ? cloneMap_(last.Coach) : {},
      Focus: last ? (last.Focus || []).slice() : []
    };
    rowAt = 0;
  }

  mergeRatings_(ver.Self = ver.Self || {}, body.self);
  mergeRatings_(ver.Coach = ver.Coach || {}, body.coach);
  if (body.focus !== null && body.focus !== undefined && body.focus.length !== undefined)
    ver.Focus = body.focus.slice(0, 20).map(String);

  ver.UpdatedAt = now.toISOString();
  ver.UpdatedBy = String(body.by || (who.role === 'rep' ? 'rep' : 'coach')).slice(0, 60);

  var row = [ver.RepID, ver.VersionID, ver.CreatedAt, ver.ClosesAt, ver.Campaign,
             JSON.stringify(ver.Self), JSON.stringify(ver.Coach), JSON.stringify(ver.Focus || []),
             ver.UpdatedAt, ver.UpdatedBy];
  var at = rowAt || sh.getLastRow() + 1;
  sh.getRange(at, 6, 1, 3).setNumberFormat('@');
  sh.getRange(at, 1, 1, HEAD.length).setValues([row]);
  SpreadsheetApp.flush();

  // what the sheet holds now, not what we meant to write
  var back = rowToVersion_(sh.getRange(at, 1, 1, HEAD.length).getValues()[0]);
  if (!back || back.RepID !== ver.RepID || back.VersionID !== ver.VersionID)
    return json_({ ok: false, api: API, error: 'the sheet did not keep the save' });

  return json_({ ok: true, api: API, version: who.role === 'rep' ? repView_(back) : back, opened: opened,
                 edited: !!target, rated: Object.keys(back.Self).length });
}

/* { key, action:'saveCatalog', catalog, baseRev, by }   coach only
   Optimistic concurrency, same as the hub's sync: if someone else edited the
   skills since this browser last read them, hand theirs back rather than
   silently flattening it. */
function saveCatalog_(body) {
  if (!(body.catalog instanceof Array) || !body.catalog.length)
    return json_({ ok: false, error: 'catalog must be a non-empty array' });
  var cur = readCatalog_();
  if (body.baseRev !== undefined && Number(body.baseRev) !== cur.rev)
    return json_({ ok: false, conflict: true, catalog: cur.catalog, catalogRev: cur.rev });
  var next = cur.rev + 1;
  writeCatalog_(body.catalog, next, String(body.by || ''));
  return json_({ ok: true, catalogRev: next });
}

/* First run anywhere: the coaches' dashboard offers its built-in list so there
   is something to edit (coach only). Taken only if nothing is stored, so forty browsers
   loading at once can't fight over it. */
function seedCatalog_(body) {
  var cur = readCatalog_();
  if (cur.catalog && cur.catalog.length)
    return json_({ ok: true, catalog: cur.catalog, catalogRev: cur.rev, seeded: false });
  if (!(body.catalog instanceof Array) || !body.catalog.length)
    return json_({ ok: false, error: 'catalog must be a non-empty array' });
  writeCatalog_(body.catalog, 1, 'seed');
  return json_({ ok: true, catalog: body.catalog, catalogRev: 1, seeded: true });
}

/* ── helpers ────────────────────────────────────────────────────────── */
function readAll_() {
  var sh = sheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, HEAD.length).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var v = rowToVersion_(vals[i]);
    if (v) out.push(v);
  }
  return out;
}
/* one sheet row -> one version, or null for a row with no rep or no version id */
function rowToVersion_(r) {
  if (!String(r[0] || '').trim() || !String(r[1] || '').trim()) return null;
  return {
    RepID: String(r[0]), VersionID: String(r[1]),
    CreatedAt: iso_(r[2]), ClosesAt: iso_(r[3]), Campaign: String(r[4] || ''),
    Self: parseMap_(r[5]), Coach: parseMap_(r[6]), Focus: parseList_(r[7]),
    UpdatedAt: iso_(r[8]), UpdatedBy: String(r[9] || '')
  };
}
function findRow_(sh, repId, versionId) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var keys = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < keys.length; i++)
    if (String(keys[i][0]).trim() === repId && String(keys[i][1]).trim() === versionId)
      return i + 2;
  return 0;
}
/* a rating is a whole number 1–10 or it isn't a rating */
function mergeRatings_(into, patch) {
  if (!patch || typeof patch !== 'object') return;
  for (var k in patch) {
    if (!Object.prototype.hasOwnProperty.call(patch, k)) continue;
    var v = patch[k];
    if (v === null || v === undefined || v === '') { delete into[k]; continue; }
    v = Math.round(Number(v));
    if (!(v >= 1 && v <= 10)) { delete into[k]; continue; }
    into[k] = v;
  }
}
function cloneMap_(m) {
  var o = {};
  for (var k in m) if (Object.prototype.hasOwnProperty.call(m, k)) o[k] = m[k];
  return o;
}
function readCatalog_() {
  var sh = catSheet_();
  var rev = Number(sh.getRange('B1').getValue() || 0);
  var text = readChunks_(sh);
  var cat = null;
  try { cat = text ? JSON.parse(text) : null; } catch (e) { cat = null; }
  return { rev: rev, catalog: (cat instanceof Array) ? cat : null };
}
function writeCatalog_(catalog, rev, by) {
  var sh = catSheet_();
  writeChunks_(sh, JSON.stringify(catalog));
  sh.getRange('B1').setValue(rev);
  sh.getRange('B2').setValue(new Date().toISOString());
  sh.getRange('B3').setValue(by || '');
  SpreadsheetApp.flush();
}
/* The catalog is split across cells so it can grow past one cell's limit, and
   every chunk is stored behind a "~" so Sheets can never read one as a
   formula, a number or TRUE — the same guard the hub's sync needed. */
function writeChunks_(sh, text) {
  var parts = [];
  for (var i = 0; i < text.length; i += CHUNK) parts.push([CHUNK_MARK + text.substr(i, CHUNK)]);
  if (!parts.length) parts = [[CHUNK_MARK]];
  var last = Math.max(sh.getLastRow(), 4);
  if (last >= 4) sh.getRange(4, 2, last - 3, 1).clearContent();
  var target = sh.getRange(4, 2, parts.length, 1);
  target.setNumberFormat('@');
  target.setValues(parts);
}
function readChunks_(sh) {
  var last = sh.getLastRow();
  if (last < 4) return '';
  var vals = sh.getRange(4, 2, last - 3, 1).getValues();
  return vals.map(function (r) {
    var s = String(r[0] || '');
    return s.charAt(0) === CHUNK_MARK ? s.slice(1) : s;
  }).join('');
}
function parseMap_(v) {
  try { var o = JSON.parse(String(v || '{}')); return (o && typeof o === 'object' && !(o instanceof Array)) ? o : {}; }
  catch (e) { return {}; }
}
function parseList_(v) {
  try { var a = JSON.parse(String(v || '[]')); return (a instanceof Array) ? a : []; }
  catch (e) { return []; }
}
function iso_(v) { return v instanceof Date ? v.toISOString() : String(v || ''); }
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}
