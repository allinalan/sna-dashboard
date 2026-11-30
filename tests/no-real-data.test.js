// PRIV-01 guard: this public page must not ship person-linked sample records, and demo data must be synthetic.
// Structural checks on the shipped files; the browser behaviour is covered by the Stage 2 harness (see the PR).
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

ok(!/\bconst SEED\s*=/.test(html), "no SEED array in the page");
ok(!/real Fall 20\d\d/i.test(html), "no 'real Fall' data block");
ok(!/DATA\s*=\s*SEED/.test(html), "no fallback from a failed load to sample rows");
ok(/if\(!REP_PARAM\)\{MODE=HAVE_DATA\?"admin":"offline"/.test(html), "coach view with no data = offline screen");
ok(/if\(!HAVE_DATA\)\{MODE="offline"/.test(html), "rep link with no data = offline screen, not 'not launched'");
ok(/id="offline-retry"/.test(html) && /function retryNow\(/.test(html), "offline screen has a retry");
ok(/id="stale-banner"/.test(html), "stale data is said at the top");
ok(/const DEMO_MODE=new URLSearchParams\(location\.search\)\.get\("demo"\)==="1"/.test(html), "demo only when asked for");
ok(/demo mode: no live requests/.test(html), "demo mode refuses cross-origin requests");
ok(/class="demo-banner"/.test(html), "demo mode is labelled");

global.window = {};
require(path.join(root, "demo/synthetic-mentees.js"));
const rows = window.SNA_SYNTHETIC_MENTEES;
ok(Array.isArray(rows) && rows.length >= 6, "demo rows exist");
ok(rows.every(r => r.synthetic === true && /^d\d\d$/.test(r.id)), "every demo row is marked synthetic with a d-id");
ok(rows.every(r => r.sales.length === 17 && r.acct.length === 17), "demo rows have the page's shape");
ok(rows.every(r => /^Demo /.test(r.region) && r.manager === "Demo Manager"), "demo places and managers are labelled");

// no shipped file carries the old sample ids' person fields (name/region/manager/pay/goal together)
for (const f of ["index.html", "tools/dev-server.js"]) {
  const s = fs.readFileSync(path.join(root, f), "utf8");
  ok(!/\{id:"r\d\d",name:"[^"]+",region:"[^"]+",manager:/.test(s), f + " has no person-linked record literal");
}
console.log(`all ${n} passing`);
