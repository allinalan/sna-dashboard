/* SYNTHETIC demo data for ?demo=1 only. Every person here is invented; no field comes from a real mentee.
   Same shape the dashboard's offline/demo path reads: id, name, region, manager, tier, pay, goal, joinWeek,
   apptsCompleted, recs, sales[17], acct[17]. Numbers come from a fixed pseudo-random sequence so screenshots
   and tests are repeatable. */
(function () {
  var names = ["Quinn Ardent", "Rowan Vesper", "Casey Holt", "Drew Larkin", "Emery Vance", "Finley Moss",
               "Gray Whitlock", "Harper Quill", "Indigo Park", "Jules Fairbanks", "Sage Calloway", "Lane Okafor"];
  var regions = ["Demo North", "Demo South", "Demo East", "Demo West"];
  var seed = 20261130;
  function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
  window.SNA_SYNTHETIC_MENTEES = names.map(function (name, i) {
    var joinWeek = i === 10 ? 5 : 1;
    var sales = [], acct = [];
    for (var w = 1; w <= 17; w++) {
      if (w < joinWeek || w > 14) { sales.push(null); acct.push(null); continue; }
      var s = Math.round(rnd() * 9000);
      sales.push(rnd() < 0.08 ? 0 : s);
      acct.push(rnd() < 0.55 ? 1 : (rnd() < 0.5 ? 0.5 : 0));
    }
    return { id: "d" + String(i + 1).padStart(2, "0"), name: name, region: regions[i % 4], manager: "Demo Manager",
             tier: i % 3 === 0 ? "Dojo" : "Path", pay: "demo", goal: "$40k (demo)", joinWeek: joinWeek,
             apptsCompleted: 20 + Math.round(rnd() * 40), recs: 30 + Math.round(rnd() * 60),
             sales: sales, acct: acct, synthetic: true };
  });
})();
