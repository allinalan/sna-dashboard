// node tests/campaign-rule.test.js
// The one campaign rule (Alan, 2026-12-24). The block is the same text in the dashboard and the hub
// (this hash is pinned in both repos), and the sharpninja repo's test_checkin_week.py and
// appsscript/tests/campaign-rule.test.js pin the same table for the Mac jobs and the Apps Script.
"use strict";
const assert = require("assert"), crypto = require("crypto"), fs = require("fs"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const block = (src.match(/\/\*CAMPAIGN_RULE_BEGIN\*\/[\s\S]*?\/\*CAMPAIGN_RULE_END\*\//) || [])[0];
if(!block){ console.error("FAIL: no CAMPAIGN_RULE block in index.html"); process.exit(1); }
const SHA = "66b64c9c48bf172be7cffe66b629575628d53ac8dd8779266d51f53bab4eb0b1";
const D = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
const ymd = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
let n = 0; const eq = (a, b, w) => { n++; assert.deepStrictEqual(a, b, w); };
eq(crypto.createHash("sha256").update(block).digest("hex"), SHA, "the block changed: change the other repo's copy and both hashes with it");
const R = new Function(block + ";return {campaignOn, campaignStartOf, campaignLength};")();
eq(["Spring 2026","Summer 2026","Fall 2026","Spring 2027","Summer 2027","Fall 2027"].map(c => ymd(R.campaignStartOf(c))),
   ["2026-01-06","2026-04-28","2026-09-01","2027-01-05","2027-04-27","2027-09-07"], "the contract's start days");
for(const [day, want] of [["2026-08-31","Summer 2026"],["2026-09-01","Fall 2026"],["2026-12-29","Fall 2026"],["2027-01-01","Fall 2026"],
  ["2027-01-04","Fall 2026"],["2027-01-05","Spring 2027"],["2027-04-26","Spring 2027"],["2027-04-27","Summer 2027"],
  ["2027-09-06","Summer 2027"],["2027-09-07","Fall 2027"],["2028-01-03","Fall 2027"]]) eq(R.campaignOn(D(day)), want, day);
eq(["Summer 2026","Fall 2026","Spring 2027"].map(R.campaignLength), [17, 18, 17], "lengths");
eq([R.campaignOn(new Date(NaN)), R.campaignStartOf("Fall"), R.campaignStartOf("")], ["", null, null], "nothing readable is no campaign (and never a loop)");
// the page around it, with the clock moved: which campaign is current, and which one the planner opens on
const page = src.slice(src.indexOf("/*CAMPAIGN_RULE_BEGIN*/"), src.indexOf("/* one rep's weekly sales inside ANY campaign"));
const at = iso => { const now = D(iso); class Clock extends Date { constructor(...a){ a.length ? super(...a) : super(+now + 36e5); } }
  return new Function("Date", page + ";return [currentCampaign(), nextCampaign(), PLAN_CAMPAIGN, PERIOD.weeks, campaignEnded('Fall 2026')];")(Clock); };
eq(at("2026-11-30"), ["Fall 2026", "Spring 2027", "Fall 2026", 18, false]);
eq(at("2026-12-24"), ["Fall 2026", "Spring 2027", "Spring 2027", 18, false]);
eq(at("2027-01-02"), ["Fall 2026", "Spring 2027", "Spring 2027", 18, false], "New Year's weekend: still Fall, still planning Spring");
eq(at("2027-01-05"), ["Spring 2027", "Summer 2027", "Spring 2027", 17, true]);
eq(at("2027-04-28"), ["Summer 2027", "Fall 2027", "Summer 2027", 17, true], "a campaign that starts in April is not already planning the one after");
eq(/getMonth\(\) ?<= ?3|m ?<= ?3 ?\? ?"Spring"/.test(src), false, "nothing on the page picks a campaign by the month");
console.log("campaign rule: " + n + " checks passed");
