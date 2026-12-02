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
 * and the page are public, so nothing in them can be a secret. The rules are
 * the SNA auth v2 block further down (the same text in the hub and check-in
 * scripts): a coach sends the coach key, a mentee sends the RepID and the
 * token from their personal link (?rep=<RepID>#k=<token>). Script Properties
 * (Project Settings ▸ Script properties) hold the secrets: COACH_KEYS (each
 * coach's key fingerprint, 2026-12-02; the old shared COACH_KEY until it is
 * deleted), REP_LINK_SECRET (the same value in all three scripts), optionally
 * REP_LINK_SECRET_PREV + REP_LINK_SECRET_PREV_UNTIL during a rotation, and
 * REP_LINK_REGISTRY_ID (the private "SNA Rep Links" sheet: per-mentee link
 * version and revocation). A rep may only write their own board, never the
 * Coach column, and never sees the Coach column or who last saved. Missing
 * or wrong: {ok:false, error:"unauthorized", why:<reason>} and nothing is
 * written. GET serves the skill catalog and nothing else: that list is the
 * same for everyone and is public by design. A coach's save is signed with
 * the name their key carries (UpdatedBy, the catalog's "by"), whatever the
 * page sent; POST {action:'authStatus', key} tells a coach which coach keys
 * this copy holds, by name, never a key.
 *
 * If you ever change this file, you must Deploy ▸ Manage deployments ▸ edit ▸
 * New version, or the web app keeps serving the old code.
 */

// What this deployment can do, sent with every reply so the page never offers
// something the deployed copy would get wrong. 2 = saveSkills takes versionId
// (correct a version in place) and answers with the row as read back. 3 =
// reads are POST {action:'read'} with a coach key or a signed rep link, and
// GET serves the catalog only. 4 = SNA auth v2: versioned, expiring links
// (#k=<v>.<e>.<sig>), a registry, a rotation window and attempt limits. 5 = a
// key per coach (COACH_KEYS), saves signed with the key's name, authStatus. A
// copy from before 2026-10-06 sends no api at all, and the page hides the Edit
// button until it sees a 2.
var API = 5;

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
  authSetupNotes_().forEach(function (n) { Logger.log('AND: Project Settings > Script properties: ' + n); });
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
  signBy_(body, who);                              // a named coach key's saves carry its name

  if (body.action === 'authStatus') {
    if (!who || who.role !== 'coach') return denied_(who ? 'coach_only' : '');
    try { var st = authStatus_(who); st.ok = true; st.api = API; return json_(st); }
    catch (err) { return json_({ ok: false, api: API, error: String(err) }); }
  }

  if (body.action === 'read') {
    if (!who) return denied_();
    try { return read_(who, body); } catch (err) { return json_({ ok: false, api: API, error: String(err) }); }
  }
  if (body.action === 'repLinks') {
    if (!who || who.role !== 'coach') return denied_(who ? 'coach_only' : '');
    try { return repLinks_(body); } catch (err) { return json_({ ok: false, api: API, error: String(err) }); }
  }
  if (body.action !== 'saveSkills' && body.action !== 'saveCatalog' && body.action !== 'seedCatalog')
    return json_({ ok: false, api: API, error: 'unknown action' });
  if (!who) return denied_();
  if (body.action !== 'saveSkills' && who.role !== 'coach') return denied_('coach_only');
  if (who.role === 'rep') {
    if (body.repId !== undefined && body.repId !== null && String(body.repId).trim() !== who.repId)
      return denied_('not_your_record');
    if (hasKeys_(body.coach)) return denied_('coach_only');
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

/* { key, action:'repLinks', repIds?:[...] } → a fresh personal link per rep
   (mintLink_ in the auth block), for Alan or the hub to send. No repIds =
   every RepID with a row here. A revoked mentee comes back with no url. */
function repLinks_(body) {
  if (!linkSecrets_().length || !linkRegistry_())
    return json_({ ok: false, api: API, error: 'not_configured', why: authSetupNotes_().join(' ') });
  var ids = (body.repIds instanceof Array) ? body.repIds : null;
  if (!ids) {
    var seen = {};
    ids = [];
    readAll_().forEach(function (r) { if (!seen[r.RepID]) { seen[r.RepID] = true; ids.push(r.RepID); } });
  }
  var links = [], skipped = [];
  for (var i = 0; i < ids.length && i < 500; i++) {
    var l = mintLink_(ids[i]);
    if (l) links.push(l); else skipped.push(String(ids[i] == null ? '' : ids[i]).slice(0, 40));
  }
  return json_({ ok: true, api: API, links: links, skipped: skipped });
}

/*SNA_AUTH_BEGIN*/
/* ── Who is calling: SNA auth v2 (2026-11-30; a key per coach 2026-12-02) ──
   THIS BLOCK IS THE SAME TEXT in four scripts: SNA-Skills-Sync.gs
   (sna-dashboard), SharpNinja-Hub-Sync.gs and SNA-Money.gs (sna-master-hub)
   and SharpNinja-Setup.gs (sharpninja, the check-in script). Change all four
   together. Each repo's tests check the same hash and vectors, so a copy that
   drifts fails a test.

   A COACH sends their own coach key as `key` in the POST body. Every coach
   (and the Mac jobs) has a key of their own, so one can be revoked or
   replaced without touching anyone else's, and a write made with one is
   signed with its name (signBy_). The keys are one Script Property, the same
   text in all four scripts:
       COACH_KEYS  {"Alan":"<fingerprint>","Alan:mac":"<fingerprint>","Ben":"<fingerprint>"}
     label        a coach's name, then optionally ":" and a device; letters
                  and digits. The name is what a write records as `by`, so
                  "Alan:mac" (the Mac jobs' key) signs as Alan.
     fingerprint  coachHash_(key): SHA-256 of "sna-coach-key|" + the key, as
                  64 lowercase hex characters. It is not a key and nobody can
                  sign in with it, so pasting it, or seeing it in Project
                  Settings, gives nothing away.
   A presented key is only ever compared if it is itself 22+ characters with
   10+ different ones (128 bits of random base64url): a weaker one is refused
   first, whatever COACH_KEYS holds. Revoking a coach = taking their entry out
   of COACH_KEYS; nothing here is cached, so the next call already refuses it.
   An entry whose fingerprint another entry (or an old shared key) also has
   names nobody, so it is refused. Anything malformed turns off what it
   touches and never lets more in.
   THE OLD SHARED KEY: COACH_KEY (MONEY_KEY in SNA Money) is still accepted,
   with no name, until it is deleted; a write made with it keeps the name
   the page sent, as before. A shorter or plainer one is off.

   A MENTEE sends `rep` and `k` from their personal link:
       https://allinalan.github.io/sna-dashboard/?rep=<RepID>#k=<v>.<e>.<sig>
     v    the mentee's link version. The private registry sheet's RepLinks tab
          holds it (no row = 1). Raising it voids every older link of that one
          mentee and nobody else's. Revoked=Y there refuses all of their links.
     e    the last day the link works, in whole days since 1970-01-01 (UTC).
          A link is minted for LINK_DAYS days; every text that carries a link
          carries a fresh one, so an active mentee never sees one expire.
     sig  HMAC-SHA256(secret, "sna-link-v2|" + RepID + "|" + v + "|" + e),
          base64url, the first 32 characters (192 bits).
   The part after # never reaches a server, a log or a Referer. The page reads
   it, keeps it for the tab, and takes it out of the address bar.

   Script Properties (names here; values only in Project Settings):
     COACH_KEYS                   the coaches' key fingerprints (above)
     COACH_KEY / MONEY_KEY        the old shared key, until it is deleted
     REP_LINK_SECRET              43+ characters of random base64url (256 bits)
     REP_LINK_SECRET_PREV         the secret before the last rotation (optional)
     REP_LINK_SECRET_PREV_UNTIL   yyyy-mm-dd, the last day PREV still verifies
     REP_LINK_REGISTRY_ID         the private "SNA Rep Links" spreadsheet
   Anything missing or too weak fails closed: no coach, no mentee.

   A RIGHT CREDENTIAL IS ALWAYS ACCEPTED, whatever wrong ones came before it
   (the lockout fix, 2026-11-30). Wrong guesses used to pause the check for
   everyone of that kind, which let anyone switch off every coach, one
   mentee's links or the Mac jobs' feed key by sending junk. Now:
   - what bounds an unauthenticated request is the ORDER of the checks: the
     cheap ones first (the shape of the key or token, the constant-time key
     compare, the link's HMAC, its dates), and the registry sheet only for a
     link whose signature is already good. A wrong key or a forged link reads
     no sheet and writes none.
   - wrong guesses are COUNTED, never used to refuse: one CacheService number
     per kind (coach, rep, feed), kept AUTH.failWindowS after the last one.
     Reaching AUTH.warnAt[kind] writes one line to the script's execution log
     (the kind and the count, nothing a caller sent). A wrong value is never
     remembered and refused from memory: after a rotation, or a key changed
     in one script before another, yesterday's wrong value is today's right
     one.
   No credential, token, key or fingerprint is ever written to a log, a sheet
   or the cache. */
var AUTH = {
  coachKeysProp: 'COACH_KEYS', legacyProps: ['COACH_KEY', 'MONEY_KEY'],
  secretProp: 'REP_LINK_SECRET', prevProp: 'REP_LINK_SECRET_PREV',
  prevUntilProp: 'REP_LINK_SECRET_PREV_UNTIL', registryProp: 'REP_LINK_REGISTRY_ID',
  registryTab: 'RepLinks', registryHead: ['RepID', 'Version', 'Revoked', 'UpdatedAt', 'UpdatedBy', 'Note'],
  minCoach: 22, minCoachDistinct: 10, maxCoach: 200, maxCoachKeys: 20,
  minSecret: 43, sigLen: 32, linkDays: 120, regCacheS: 60,
  warnAt: { coach: 20, rep: 50, feed: 20 }, failWindowS: 900,
  labelRe: /^([A-Za-z][A-Za-z0-9]{0,19})(?::[A-Za-z0-9]{1,20})?$/,
  fpRe: /^[0-9a-f]{64}$/,
  repIdRe: /^[A-Za-z0-9_.-]{1,40}$/,
  tokenRe: /^([1-9][0-9]{0,5})\.([0-9]{5,6})\.([A-Za-z0-9_-]{32})$/,
  dashboard: 'https://allinalan.github.io/sna-dashboard/'
};
var AUTH_WHY = '';   // why the last caller_ found nobody (see authWhy_)

/* {role:'coach', coach:<the key's name; '' for the old shared key>, cred:<its
   COACH_KEYS label, or the old key's property>} | {role:'rep', repId} |
   null (then authWhy_() says why) */
function caller_(body) {
  AUTH_WHY = '';
  body = body || {};
  var hasKey = typeof body.key === 'string' && body.key !== '';
  if (hasKey) {
    var c = coachFor_(body.key);
    if (c) return { role: 'coach', coach: c.name, cred: c.cred };
  }
  var hasLink = typeof body.rep === 'string' && body.rep !== '' && typeof body.k === 'string' && body.k !== '';
  if (hasLink) {
    var rep = verifiedRep_(body);
    if (rep) { AUTH_WHY = ''; return { role: 'rep', repId: rep }; }
    return null;
  }
  if (!AUTH_WHY) AUTH_WHY = 'no_credential';
  return null;
}
/* no_credential · coach_key_invalid · link_invalid · link_replaced · link_expired · not_configured */
function authWhy_() { return AUTH_WHY || 'no_credential'; }

function authProps_() { return PropertiesService.getScriptProperties(); }

/* the coach a presented key belongs to, {name, cred}, or null (AUTH_WHY then
   says why). Script Properties are read on every call: a key taken out of
   COACH_KEYS is refused by the very next one. */
function coachFor_(key) {
  var c = coachCreds_();
  if (!c.named.length && !c.legacy.length) { AUTH_WHY = 'not_configured'; return null; }
  var hit = null;
  if (strongKey_(key)) {
    var fp = coachHash_(key);
    for (var i = 0; i < c.named.length; i++) if (sameText_(fp, c.named[i].fp)) hit = { name: c.named[i].name, cred: c.named[i].label };
    for (var j = 0; j < c.legacy.length; j++) if (!hit && sameText_(fp, c.legacy[j].fp)) hit = { name: '', cred: c.legacy[j].prop };
  }
  if (hit) return hit;
  authFail_('coach');
  AUTH_WHY = 'coach_key_invalid';
  return null;
}
/* the floor for every coach key, stored or presented: 22-200 characters, 10+ different */
function strongKey_(k) {
  k = String(k == null ? '' : k);
  if (k.length < AUTH.minCoach || k.length > AUTH.maxCoach) return false;
  var seen = {}, n = 0;
  for (var i = 0; i < k.length; i++) if (!seen[k.charAt(i)]) { seen[k.charAt(i)] = 1; n++; }
  return n >= AUTH.minCoachDistinct;
}
/* a key's fingerprint: SHA-256 of "sna-coach-key|" + key, 64 lowercase hex */
function coachHash_(key) {
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'sna-coach-key|' + key, Utilities.Charset.UTF_8), h = '';
  for (var i = 0; i < d.length; i++) h += ('0' + (d[i] & 255).toString(16)).slice(-2);
  return h;
}
/* every coach key this script takes, from Script Properties, on every call:
   {named:[{label, name, fp}], legacy:[{prop, fp}], problems:[...], keysFp}.
   keysFp is the first 16 characters of COACH_KEYS's own fingerprint, so the
   guided script can check each script holds exactly the text it composed.
   problems name properties and labels, never a key or a fingerprint. */
function coachCreds_() {
  var p = authProps_(), out = { named: [], legacy: [], problems: [], keysFp: '' }, list = [];
  var raw = String(p.getProperty(AUTH.coachKeysProp) || '').trim();
  if (raw) {
    out.keysFp = coachHash_(raw).slice(0, 16);
    var obj = null;
    try { obj = JSON.parse(raw); } catch (err) { obj = null; }
    if (!obj || typeof obj !== 'object' || obj instanceof Array) {
      out.problems.push(AUTH.coachKeysProp + ' is not like {"Name":"fingerprint"}: no named coach key works.');
    } else {
      var bad = 0;
      for (var label in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, label)) continue;
        var m = AUTH.labelRe.exec(label), fp = String(obj[label] == null ? '' : obj[label]).trim().toLowerCase();
        if (!m || !AUTH.fpRe.test(fp) || list.length >= AUTH.maxCoachKeys) { bad++; continue; }
        list.push({ label: label, name: m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase(), fp: fp });
      }
      if (bad) out.problems.push(bad + (bad === 1 ? ' entry' : ' entries') + ' in ' + AUTH.coachKeysProp +
                                 ' not "Name" or "Name:device" with a 64-character fingerprint (or past ' + AUTH.maxCoachKeys + '): ignored.');
    }
  }
  for (var i = 0; i < AUTH.legacyProps.length; i++) {
    var k = String(p.getProperty(AUTH.legacyProps[i]) || '');
    if (!k) continue;
    if (strongKey_(k)) out.legacy.push({ prop: AUTH.legacyProps[i], fp: coachHash_(k) });
    else out.problems.push(AUTH.legacyProps[i] + ' is weaker than ' + AUTH.minCoach + ' random characters: it is off.');
  }
  for (var a = 0; a < list.length; a++) {
    var twice = false;
    for (var b = 0; b < list.length; b++) if (b !== a && list[b].fp === list[a].fp) twice = true;
    for (var c = 0; c < out.legacy.length; c++) if (out.legacy[c].fp === list[a].fp) twice = true;
    if (twice) out.problems.push(AUTH.coachKeysProp + ' "' + list[a].label + '" is the same key as another entry or the old shared key,' +
                                 ' so it names nobody: refused.');
    else out.named.push(list[a]);
  }
  return out;
}
/* a write made with a named coach key is signed with that name, whatever the
   page sent as `by`; the old shared key keeps the page's name; a mentee's
   body is left as it is */
function signBy_(body, who) {
  if (body && who && who.role === 'coach' && who.coach) body.by = who.coach;
  return body;
}
/* for a coach (the caller has to be one): the keys this script takes, by
   label, and which one the caller used. Fingerprints are not keys. */
function authStatus_(who) {
  var c = coachCreds_();
  return { you: { name: who.coach, key: who.cred },
           keys: c.named.map(function (n) { return { label: n.label, name: n.name, fp: n.fp }; }),
           oldShared: c.legacy.map(function (l) { return l.prop; }),
           keysFp: c.keysFp, problems: c.problems };
}

/* the RepID a (rep, k) pair proves, or '' (AUTH_WHY then says why). The
   cheap checks come first; the registry is read only for a link whose
   signature is good and whose dates are inside the policy. */
function verifiedRep_(body) {
  var id = String(body.rep || '').trim(), k = String(body.k || '').trim();
  var m = AUTH.tokenRe.exec(k);
  if (!AUTH.repIdRe.test(id) || !m) { AUTH_WHY = 'link_invalid'; return ''; }
  var v = Number(m[1]), e = Number(m[2]), sig = m[3];
  var secrets = linkSecrets_();
  if (!secrets.length) { AUTH_WHY = 'not_configured'; return ''; }
  var good = false;
  for (var i = 0; i < secrets.length; i++) if (sameText_(sig, linkSig_(secrets[i], id, v, e))) good = true;
  if (!good) { authFail_('rep'); AUTH_WHY = 'link_invalid'; return ''; }
  var today = authDay_();
  if (today > e) { AUTH_WHY = 'link_expired'; return ''; }
  if (e > today + AUTH.linkDays + 1) { AUTH_WHY = 'link_invalid'; return ''; }
  var st = linkState_(id);
  if (!st) { AUTH_WHY = 'not_configured'; return ''; }
  if (st.off || v > st.v) { AUTH_WHY = 'link_invalid'; return ''; }
  if (v < st.v) { AUTH_WHY = 'link_replaced'; return ''; }
  return id;
}

/* [current] or [current, previous] while the previous one is still honoured */
function linkSecrets_() {
  var p = authProps_(), out = [];
  var cur = String(p.getProperty(AUTH.secretProp) || '');
  if (cur.length >= AUTH.minSecret) out.push(cur);
  var prev = String(p.getProperty(AUTH.prevProp) || ''), until = String(p.getProperty(AUTH.prevUntilProp) || '');
  var mu = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until);
  if (out.length && prev.length >= AUTH.minSecret && mu &&
      authDay_() <= Math.floor(Date.UTC(+mu[1], +mu[2] - 1, +mu[3]) / 86400000)) out.push(prev);
  return out;
}
function linkSig_(secret, repId, v, e) {
  var mac = Utilities.computeHmacSha256Signature('sna-link-v2|' + repId + '|' + v + '|' + e, secret, Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(mac).replace(/=+$/, '').slice(0, AUTH.sigLen);
}
function authDay_() { return Math.floor(Date.now() / 86400000); }

/* RepID (any case) -> {v, off}, from the registry sheet, cached AUTH.regCacheS
   seconds. null when no registry is configured or it can't be read. */
function linkRegistry_() {
  var id = String(authProps_().getProperty(AUTH.registryProp) || '');
  if (!id) return null;
  var cache = null, hit = null;
  try { cache = CacheService.getScriptCache(); hit = cache.get('authreg:v2'); } catch (ignore) {}
  if (hit) { try { return JSON.parse(hit); } catch (ignore) {} }
  var map = {};
  try {
    var sh = SpreadsheetApp.openById(id).getSheetByName(AUTH.registryTab);
    if (!sh) return null;
    var last = sh.getLastRow();
    var head = sh.getRange(1, 1, 1, 3).getValues()[0];
    if (String(head[0]).trim() !== 'RepID' || String(head[1]).trim() !== 'Version') return null;
    var rows = last >= 2 ? sh.getRange(2, 1, last - 1, 3).getValues() : [];
    for (var i = 0; i < rows.length; i++) {
      var rid = String(rows[i][0] || '').trim().toLowerCase();
      if (!rid) continue;
      map[rid] = { v: Math.max(1, Math.floor(Number(rows[i][1])) || 1),
                   off: /^(y|yes|true|1|revoked|off)$/i.test(String(rows[i][2] == null ? '' : rows[i][2]).trim()) };
    }
  } catch (err) { return null; }
  try { if (cache) cache.put('authreg:v2', JSON.stringify(map), AUTH.regCacheS); } catch (ignore) {}
  return map;
}
function linkState_(repId) {
  var reg = linkRegistry_();
  if (!reg) return null;
  return reg[String(repId).toLowerCase()] || { v: 1, off: false };
}
/* a fresh personal link for one RepID: {repId, v, e, k, url, revoked}, or null
   when there is no secret or no registry to mint it from */
function mintLink_(repId) {
  var id = String(repId == null ? '' : repId).trim();
  if (!AUTH.repIdRe.test(id)) return null;
  var secrets = linkSecrets_(), st = linkState_(id);
  if (!secrets.length || !st) return null;
  if (st.off) return { repId: id, v: st.v, revoked: true };          // a revoked mentee gets no link
  var e = authDay_() + AUTH.linkDays, k = st.v + '.' + e + '.' + linkSig_(secrets[0], id, st.v, e);
  return { repId: id, v: st.v, e: e, k: k, revoked: false,
           url: AUTH.dashboard + '?rep=' + encodeURIComponent(id) + '#k=' + k };
}

/* wrong guesses, counted (CacheService): telemetry only. Nothing reads these
   to refuse anyone, so a cache that is down or full changes no answer. One
   number per kind, whatever was sent, so junk can't fill the cache. */
function authFailKey_(kind) { return 'authfail:' + kind; }
function authFailCount_(kind) {
  try { return Number(CacheService.getScriptCache().get(authFailKey_(kind)) || 0); }
  catch (err) { return 0; }
}
function authFail_(kind) {
  try {
    var c = CacheService.getScriptCache(), key = authFailKey_(kind), n = Number(c.get(key) || 0) + 1;
    c.put(key, String(n), AUTH.failWindowS);
    if (n === AUTH.warnAt[kind])
      console.warn('SNA auth: ' + n + ' wrong ' + kind + ' credentials within ' + Math.round(AUTH.failWindowS / 60) +
                   ' minutes of each other (counted only; every right credential is still accepted)');
  } catch (ignore) {}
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
/* what setup() prints about the properties: names and states, never values */
function authSetupNotes_() {
  var c = coachCreds_(), notes = c.problems.slice();
  if (!c.named.length && !c.legacy.length)
    notes.push('No coach key works (' + AUTH.coachKeysProp + ', or the old ' + AUTH.legacyProps.join(' / ') + '): coach access is off.');
  if (!linkSecrets_().length) notes.push(AUTH.secretProp + ' is missing or shorter than ' + AUTH.minSecret + ' characters: no mentee link verifies.');
  if (!linkRegistry_()) notes.push(AUTH.registryProp + ' is missing, or its ' + AUTH.registryTab + ' tab is not readable: no mentee link verifies.');
  return notes;
}
/*SNA_AUTH_END*/

/* refused: why is the auth block's reason unless the caller names another */
function denied_(why) { return json_({ ok: false, api: API, error: 'unauthorized', why: why || authWhy_() }); }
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
