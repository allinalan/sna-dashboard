# sna-dashboard

The Sharp Ninja Academy mentee dashboard. One page, three audiences:

| How it's opened | Who sees it |
|---|---|
| `?rep=<RepID>` | that mentee, locked to their own numbers |
| `?embed=1` | the hub's **Performance** tab, in an iframe |
| bare URL | a coach (redirects to the hub's Performance tab in production) |

**Live:** https://allinalan.github.io/sna-dashboard/

Every mentee page carries two boards, on their own tabs:

**Performance** · **Skillset**

---

## Skillset

137 skills off Alan's skillset sheet, in six categories — Demos, Service Calls,
Events, General Skills, Biz Gifts, Productivity — each rated **1–10**. That's the
whole interaction: tap a number. The catalog isn't hardcoded: coaches add,
rename and retire skills from the board itself.

It sits on its own tab rather than at the bottom of the performance page on
purpose. 137 rows would bury the sales numbers reps actually open the page for,
and a rep who has to scroll past their pace chart to rate themselves won't.

### What a rep sees

- **Four numbers up top** — overall average, how much of the skillset they've
  rated, their sharpest skill and the one that needs the reps.
- **Six bars** — the whole skillset at a glance. Tap one to open that category.
- **One category at a time.** Nobody rates 137 things in a sitting; they rate
  Demos tonight and Service Calls next week. The pills remember where they are.
- **Star up to five** as this campaign's focus, **ranked**. They pin to the top
  with `#1`…`#5`, and the top three are marked as the ones that actually count.
  Arrows reorder them.
- **Sort** any category: sheet order, lowest first, highest first, A–Z, or
  biggest change since the last version. Sorting by anything but sheet order
  dissolves the blocks — when you ask for "lowest first" you want the weakest
  skills in the category, not the weakest inside each block — so each row wears
  its block name instead.
- **Tap the live number again to clear it** — a rating you're no longer sure of
  is worse than no rating.
- **The key** — four cards above the skills saying what a 1–10 means (table
  below), and under it a fold-out **How to use the skillset tracker**. The
  how-to is open until a rep has rated something, then folds to one line; it
  remembers if they open or close it. A rated skill also wears its level in
  words beside its name (`6 · Varsity`).
- **What each section means** — one line under every section heading
  ("Selling Ultimates", "Dropping Down Sets", …) so a rep in their first month
  knows what they are rating. The wording for the sections off Alan's sheet is
  built in (`SK_GROUP_DESC` in `index.html`); a coach rewrites any of them from
  **Edit skills**, and that line is stored on the section in the catalog and wins.
- **A Save bar** pinned to the bottom of the screen — see [Saving](#saving).

Colour is the grade, so a board reads at arm's length. The levels are Alan's
wording (2026-10-06; before that they were Ben's "Learning it / Adequate /
Strong / Master"):

| | | |
|---|---|---|
| **1–3** | New Rep / New to You | Still memorizing it. Not getting results with it yet. |
| **4–6** | Varsity / Adequate | Getting results. Probably your second year using this skill. |
| **7–8** | CSP Level | You're a pro at this. You can do it at the level of someone who sells $300k+ a year. |
| **9–10** | Elite CSP | You could give a national-level talk on this topic. |

**The overall number is the average of the six section averages**, not of all 137
skills. Otherwise General Skills — 44 of the 137 — quietly decides a rep's score
on its own while Productivity's 8 barely register. Each category carries a
weight so that can be tilted later; every weight is 1 today.

### What a coach sees

From the Performance tab: **Rep** ▸ pick a mentee ▸ **Skillset**. Or straight
from the team board's **Skillset** section, or the `skillset ↗` link on the
hub's Mentees roster.

- Their mentee's self ratings, read-only under the **Self rating** lens.
- **Coach rating** — the coach's own read of the same skill, in its own column.
  **Reps never see it**, and the storage script enforces that: a rep's page is
  never sent the Coach column and can't write it (see [Who may read and write
  what](#who-may-read-and-write-what)). A rep rating themselves and their coach rating them
  never overwrite each other: only the cells that changed go up the wire, and
  the script merges them.
- **Blind spots** — anywhere self and coach are **3 or more apart**. That list is
  the conversation. A rep who scores themselves a 9 on closing while their coach
  has them at 4 doesn't need more reps, they need to see the tape.
- A **team board** on the Performance tab: who's actually rated themselves, the
  academy average, each mentee's movement since their last version and their top
  three focus skills, and **where the academy is thinnest** — the six skills with
  the lowest mean across everyone who rated them. Those are next campaign's call
  topics, chosen from evidence rather than memory. Sort the mentees by most
  rated, highest, lowest, most improved or name.
- **Edit skills** — add a skill to a block, rename anything, retire what you've
  stopped teaching, add a block or a category, reword a section's description,
  or reset the lot back to the original sheet. Retiring archives rather than
  deletes, so the ratings already given to a skill survive in the versions that
  carry them, and renaming keeps a skill's id so its history follows the new
  name. Emptying a description box means "show nothing there", not "go back to
  the built-in line". Reps can't reach any of it.

### Ratings are versioned, and never reset

A self rating with no history is a mood ring. Each rep's board is a series of
dated **versions**. A version stays editable for **a week**; the first rating
after that week closes opens a new one, **carrying every rating forward**. So a
rep always just rates "now" without thinking about versions, September's board
is still there in January, and the delta between two versions is the progress —
per skill, per category and overall.

The rollover is decided by the **script**, not the browser, so forty devices with
forty slightly wrong clocks can't disagree about which version an edit belongs
to. The browser proposes the new version's id and the script adopts it, so both
sides name the same version; if two people roll over at once, the second finds
the first's version already open and merges into it.

Pick a version from the row of dates to see what a board looked like then.

### Correcting a past version

Past versions used to be strictly read-only ("they're the record", Ben,
2026-09-21). Since 2026-10-06 (Alan) a closed version can be **corrected in
place**: open the date, press **Edit this version**, change it, then **Save
changes** or **Cancel**. A rep corrects their own column, a coach corrects the
coach column, and neither can touch the other's.

- It is always a deliberate act. Nothing is sent until Save changes is pressed,
  the leave-the-page net never sends a correction, and stepping away with
  unsaved changes asks first.
- A corrected version wears **edited &lt;date&gt;** on its date pill (its
  `UpdatedAt` is later than its `ClosesAt`).
- Later versions keep the numbers they carried forward at the time. Correcting
  September does not rewrite October.
- It needs the storage script at **API 2**. Against an older deployment the same
  save would land in the *open* version, so the Edit button, and the how-to
  line about it, only appear once the feed answers `api: 2`. The page also
  checks that the answer names the version it aimed at.

### Saving

Ratings used to save themselves a second after each tap, behind a small
"saved ✓" in the heading that had scrolled out of sight by the second skill.
Since 2026-10-06 there is a **Save bar pinned to the bottom of the screen**
whenever the board can be rated:

| The bar says | Meaning |
|---|---|
| *No changes to save* | nothing waiting; shows when the version was last saved |
| *3 changes not saved yet* · **Save** | tapped, not sent |
| *Saving…* | waiting for the sheet |
| *Saved ✓ 2:14PM · the sheet has it* | the script wrote the row, **read it back**, and the numbers match what was sent |
| *⚠ Not saved* · **Try again** | the sheet couldn't be reached or refused; the changes are still on screen and in the queue |
| *⚠ Check the board* | the sheet answered, but its copy doesn't match what was tapped |
| *Correcting the Sep 22 version* · **Cancel** · **Save changes** | a past version is being corrected |

There is one net under the button: leaving the page, switching to the
Performance tab, or picking another mentee **sends whatever is still waiting**,
so a rep who rates forty skills on a phone and closes the tab loses none of
them. (Corrections to a past version are the exception, above.)

Inside the hub the dashboard is a frame as tall as its content, so "the bottom
of the screen" is the hub's. The bar reads where the frame sits in the hub's
window (same origin in production) and floats there. If that can't be read, as
with the local dev pair on two ports, it sits in the flow above the board.

### Deep links

- `?rep=r01&tab=skills` — opens that mentee straight onto their skillset.
- `#skills` works too.

---

## Setting up skillset storage

The tracker keeps working with no setup at all — it just saves each rating in
the browser that made it, and says so on the page. To share the ratings between
a rep and their coaches, deploy the script once:

1. **script.google.com** ▸ New project ▸ paste
   [`SNA-Skills-Sync.gs`](SNA-Skills-Sync.gs) over whatever is there ▸ name it
   **SNA Skills Sync**.
2. **Save first** (disk icon, or Cmd/Ctrl+S), then pick **`setup`** in the
   toolbar's function dropdown and click **▷ Run**. Saving matters: the dropdown
   only lists functions from the *saved* file, so before you save it still says
   `myFunction` and there's no `setup` to choose — which looks exactly like the
   step is missing.

   Google then warns **"Google hasn't verified this app"** — expected for a
   script you wrote yourself. *Review permissions* ▸ your account ▸ **Advanced**
   (bottom left) ▸ **Go to SNA Skills Sync (unsafe)** ▸ **Allow**. It only
   touches the spreadsheet it creates itself.

   The Execution log prints the URL of the new **SNA Skills Data** spreadsheet.
3. **Deploy ▸ New deployment ▸ Web app**, *Execute as* **Me**, *Who has access*
   **Anyone** ▸ Deploy ▸ copy the `/exec` URL.
4. Paste it into `CONFIG.SKILLS_URL` in `index.html` and push.

It is deliberately its own script and its own spreadsheet, separate from the
performance sheet and from the hub's data: a rep tapping numbers on their phone
can never reach the sheet the whole academy's sales run on.

If you edit the `.gs` afterwards you must **Deploy ▸ Manage deployments ▸ edit ▸
New version**, or the web app keeps serving the old code. The script says what
it can do in every reply (`api`, currently **4**); the page hides anything a
deployment is too old for instead of getting it wrong.

To check which version is deployed, open the feed in a browser (a plain GET
returns the catalog and never a rating) and look for `"api":4`:

```
<SKILLS_URL>
```

### Who may read and write what

Since 2026-11-30 the scripts decide who is calling; the page and this repo hold no
secret. The rules are the `SNA_AUTH` block in `SNA-Skills-Sync.gs`, the same text as
in the hub sync script, SNA Money and the SharpNinja check-in script (`tests/sna-auth.test.js`
pins its hash, a signature vector and a coach-key fingerprint vector). **Script properties** (Project Settings ▸ Script
properties; names here, values only there) hold the secrets:

| Property | What it is |
|---|---|
| `COACH_KEYS` | (2026-12-02) each coach's own key, as fingerprints: `{"Alan":"<fp>","Alan:mac":"<fp>","Ben":"<fp>"}`, the **same text** in all four scripts (check-in, Skills, hub, SNA Money). A fingerprint is SHA-256 of `sna-coach-key|` + the key, not a key. The label's name is what writes record as `by`. `appsscript/coach_keys.py` (sharpninja) makes the keys and puts this text on the clipboard; runbook: sharpninja `docs/COACH-KEYS-RUNBOOK.md`. |
| `COACH_KEY` | the old shared coach key (22+ random characters): still accepted, with no name, until the switch deletes it. A shorter or plainer value is off |
| `REP_LINK_SECRET` | 43+ random characters (256 bits); the **same value** in the hub and check-in scripts |
| `REP_LINK_SECRET_PREV`, `REP_LINK_SECRET_PREV_UNTIL` | only during a rotation: the old secret and the last day (yyyy-mm-dd) it still verifies |
| `REP_LINK_REGISTRY_ID` | the private "SNA Rep Links" sheet: each mentee's link version, and Revoked=Y |

- **A coach** is whoever sends a coach key (the page sends the one the hub
  keeps in the browser, in the POST body). A coach reads every version and
  writes anything, including the catalog. A save made with a coach's own key
  is signed with its name (`UpdatedBy`, the catalog's `by`), whatever the page
  sent (API 5, 2026-12-02); `authStatus` names the keys this copy holds.
- **A mentee** is a personal link `?rep=<RepID>#k=<v>.<e>.<sig>`: `v` is their
  link version in the registry (raising it retires every older link of theirs),
  `e` the last day it works (links are minted for 120 days; every reminder text
  carries a fresh one), `sig` HMAC-SHA256 of `sna-link-v2|RepID|v|e`. The token
  is after `#`, so it never reaches a server or a Referer; the page reads it,
  keeps it in memory and the tab's sessionStorage (never localStorage), and
  takes it out of the address bar with `history.replaceState`. The script saves
  only that RepID's board, never the Coach column, and answers with `RepID,
  VersionID, CreatedAt, ClosesAt, Campaign, Self, Focus, UpdatedAt` only.
- **Anyone** gets the catalog (GET). Everything else is
  `{"ok":false,"error":"unauthorized","why":<reason>}`: `no_credential`,
  `link_invalid`, `link_replaced`, `link_expired`, `coach_key_invalid` or
  `not_configured`. The page says each in words, and the ratings tapped stay on
  the device.
- **Wrong guesses never shut out a right caller** (the lockout fix, 2026-11-30).
  A right coach key or link is accepted whatever wrong ones came before it. A
  wrong key or a forged link is turned away by the cheap checks (shape, the
  constant-time compare, the HMAC, the dates) and reads no sheet; the registry
  is read only for a link whose signature is good. Wrong guesses are counted per
  kind in CacheService for 15 minutes (telemetry), and the 20th wrong coach key
  (50th forged link) in a row writes one line to the script's execution log.
- Links come from the coach-only `repLinks` action (here, in the hub sync script, or
  in the check-in script, which the Mac jobs ask with their feed key). Nothing in this
  repo contains one.

### How it stores things

Two tabs. **`Skills`** — one row per mentee per version:

| RepID | VersionID | CreatedAt | ClosesAt | Campaign | Self | Coach | Focus | UpdatedAt | UpdatedBy |
|---|---|---|---|---|---|---|---|---|---|

`Self` and `Coach` are JSON maps of `skillId → 1–10`; `Focus` is an ordered list
of skill ids, where the order is the rank. A whole board saves in one write.

**`Catalog`** — the skill list itself, as a revision-numbered JSON blob split
across cells so it can grow. The dashboard offers its built-in list the first
time it finds the tab empty; after that the stored copy wins and the board's
**Edit skills** controls write to it.

Writes are **patches** — only the skills that changed are sent, and the script
merges them into what's stored. A `null` clears one. Anything that isn't a whole
number 1–10 is dropped rather than stored.

A save normally lands in the open version (or opens a new one). A save that
carries a `versionId` is merged into **that** version instead, open or closed,
and never opens a new one; an id that isn't one of that mentee's versions is
refused rather than falling through to the open version. After every write the
script reads the row back from the sheet and answers with what it found.

A section's description rides in the catalog as `d` on the section
(`{k, n, d, s:[…]}`). No `d` = the built-in line; `""` = cleared on purpose.

### Tests and local preview

```
node tests/skills-sync.test.js    # the storage script on in-memory fakes
node tools/dev-server.js          # prints a signed rep link and how to set the dev coach key
node tests/auth-client.test.js    # the page's credential handling (k never in localStorage or a URL)
```

The dev server serves `index.html` with the sample mentees and the **real**
`SNA-Skills-Sync.gs` running on a fake sheet, so the whole Skillset tab can be
driven (rate, Save, correct a past version, fail a save) without touching
Google or anyone's ratings. `API=1` runs the script as it was before API 2;
`/__hub` shows the page inside a stand-in for the hub. The other options are at
the top of `tools/dev-server.js`.

---

## Scripts

The third tab beside Performance and Skillset: the coaches' script library, uploaded on the
hub's **Scripts** tab. It reads the **ScriptFolders** and **Scripts** tabs of this sheet (both
optional: until the hub has written them the tab says "No scripts yet") and shows every script
that isn't hidden or removed and is ticked for the mentee's program, by category and
sub-folder, with a search box, a pill per category, and **New** for 14 days. A tap opens the
script in Drive's own viewer in a sheet over the page (Escape or **Close** shuts it, **Open ↗**
goes to Drive or Docs); a link that isn't a Google Doc, Slides, Sheet or Drive file just opens.
`?rep=r01&tab=scripts` opens straight onto it. The rules for adding and moving scripts live in
the hub's README (Scripts).

`node tools/dev-server.js` fills the tab with a sample library, including a hidden, a removed
and a Masters-only script that must not show for `r01` (Path):
`http://localhost:8822/?rep=r01&tab=scripts`.

## The rest of the page

The performance board is unchanged: campaign snapshot, standards heatmap,
weekly trend, channel diagnostics, planner, assignments, check-in and call
notes. It's fed by the **Weekly** check-in form through the performance sheet,
and refreshes every 60 seconds.

Since 2026-11-30 that sheet is **not** read directly (it used to be, anonymously,
over Google's gviz endpoint, which let anyone with its id read every tab). The page
makes one `POST {action:"perfData"}` to the check-in script (`CONFIG.WEBAPP_URL`)
with the coach key or the mentee's link: a coach gets every tab; a mentee gets
their own rows (no coach notes), the assignments and scripts for their program,
and the team's weekly numbers under made-up ids with no names, words or times (for
the team strip, the board and the chart's team line); anyone else gets
"unauthorized" and the page shows a "this link needs replacing" screen that is not
retried every minute. The page no longer names the sheet.

Every load asks for all its data **at once**: perfData, the hub feed and the
rep-links switch. Until the data lands, a loading card shows, never the empty coach
board.

Reps reach the [Design Your Life worksheet](https://allinalan.github.io/sna-design-your-life/)
(`CONFIG.DYL_URL`) from two places: a **Plan your hours** row at the foot of the
"Your week" card, and a link beside the Campaign Planner's heading. The row has no
status dot of its own — the worksheet saves on the rep's phone, so the dashboard can
never tell whether it's been done — and its button is outlined, not solid, so it
never outshouts a check-in or a 1-on-1 that's actually due.

### Monthly sales vs standard

Coach view only, under the standards heatmap (Ben's ask, Alan's numbers, 2026-11-06).
One row per mentee, one column per Vector month of the campaign (Fall 2026: Sep wk 1–4,
Oct 5–8, Nov 9–12, Dec 13–17), each cell that month's sales from the check-ins against
the program's monthly standard: **The Dojo $4,000 · The Path $6,000**. The Masters has
no standard yet, so its rows show the dollars and are never judged.

- **Green** hit it, **red** under it, **amber** the month is still running. A month is
  judged on the **Thursday after its last week ends**, once that week's check-ins are in.
- **Grey** = not judged: joined after the month's first week, filed no check-in that
  month, or no standard for the program.
- **In a row under** counts back from the last judged month, across campaigns, up to 3+.
- **Every check-in counts.** Mentees pick the week number themselves and sometimes pick one
  twice: the second goes to the week its timestamp closes. The weekly charts elsewhere on
  the page still keep only the first.

The texts that follow a miss (1, 2, 3+ months in a row, each sent only after Alan approves
the month's review in Slack) come from the private sharpninja repo, which keeps the same
rule. `tests/sales-month.test.js` pins this copy: change the two together.

### Coaching calls

**Coaching Calls — [month]** counts each mentee's formal 1-on-1s for the month
against what their program owes: The Path 1, The Masters 2, The Dojo none (so the
Dojo isn't on the card). A call comes from one of two places:

- the **Calls** tab of the sheet, which Alan's Calendly feeds (booked, completed,
  cancelled), and
- a **purple square** on the hub's Weekly Check-ins board, which is how a 1-on-1 on
  Ben's calendar gets in. A coach sees a new square within a minute.

Each row reads **not booked**, **booked**, or **done ✓**, and a Masters mentee who is
partway reads **1 of 2 done · next not booked** (or **next booked**) with an amber
dot. Before 2026-10-13 that case fell through to plain "not booked", which looked as
if the purple square had never arrived. The mentee's own **Your 1-on-1** row and the
coach's call prep say the same thing.

**A month is a Vector month**, the same blocks as the hub's check-in board, not a
calendar month: weeks run Tue–Mon, each month of a campaign is four weeks, and the
last month takes what is left. Fall 2026 is Sep · Wk 1–4, Oct · Wk 5–8 (9/29–10/26),
Nov · Wk 9–12, Dec · Wk 13–17. A call on 9/30 is an October call (Alan, 2026-10-13).
The card's heading says which weeks and dates it is counting.

- **A call is filed by the week it happened in.** For a Calendly call that is the
  week of its **CallDateTime**; the Calls tab's **Month** column is the calendar
  month and is only used for a row that has no date. For a purple square it is the
  week the square is on.
- **A purple square in the same Tue–Mon week as a Calendly call is that call**, a
  coach marking Alan's call on the board, and is not counted again. (Six of the
  thirteen squares on the board on 2026-10-13 were exactly that.) Two Calendly calls
  in one week are still two.
- **A square alone in its week** is a call on Ben's calendar: booked while the week
  is running, completed once its Monday has passed. A cancelled Calendly row is not
  a call, so a square beside only a cancelled row counts by itself.
- **A square beside a call Calendly still has as booked** shows the Calendly date
  while the week runs; once the week is over the square stands as proof the call
  happened, and it reads completed.
- **The card turns over on the Tuesday a Vector month starts** (10/27 for November),
  not on the 1st.
- **OVERDUE** starts the day the month's last week does (10/20 for October, 12/22 for
  December's five weeks) for anyone who isn't done **and has no call still ahead of
  them**. Before 2026-10-13 it was the 20th of the calendar month.
- **A booked call isn't overdue** (Alan, 2026-10-13). A Calendly booking holds the
  flag off through the day of the call, and a purple square does while its week is
  running. Calendly's hourly poll marks a call completed within two hours of its
  slot, so a call still "booked" the morning after was never confirmed (a hand-added
  row, or one Calendly no longer knows about) and reads **OVERDUE · booked 10/22**.
  A Masters mentee with none done and one booked stays quiet until that call is in.

The month rule is a copy of the hub's (`campaignMonths` and `MONTH_SPLIT` in
`sna-master-hub/index.html`); if the Vector calendar ever changes there, change
`CALL_MONTH_SPLIT` here too. Both were checked against each other for
every day from 2026 through 2031 when this was written.

```
node tests/call-count.test.js     # which calls count, in which month, and when it's overdue
node tests/call-words.test.js     # the words on the card, for every state
```

### Group calls

Each mentee sees their own group-call attendance, read from the hub's **Call
Attendance** rolls (the hub's shared data, the same feed that already brings in
the calendar and the check-in board). Only rolls that are in count.

- **Your week** gets a **Group calls** row. It shows how many of the calls that
  were for them they've been on this campaign, and how many replays they still owe.
  **Your replay ↓** jumps to the make-up in their Assignments.
- A **Group Calls** section under Assignments lists every call that was for them,
  plus any they dropped in on. Each shows **On the call**, **Missed** or **Excused**,
  and, for a missed or excused call, how the replay is going: due, overdue, waiting
  on a coach, or **Made up ✓**. It follows the campaign picker. Calls that weren't
  for them and that they weren't on don't appear.
- Coaches see the same section on **Rep ▸ pick a mentee**, with a link to take the
  roll on the hub.

The counting matches the hub: calls they were on, out of the calls that were for
them, with excused calls left out. Replays never count as being on a call. A call
belongs to the campaign its Vector week's Tuesday is in (`CAMPAIGN_RULE` in `index.html`, the one rule
every SNA system shares: never pick a campaign by the month).

---

## How it looks

The look is the Master Hub's, so the hub's Performance tab (this page in an
iframe) reads as one app. The hub is the source of truth: the colour tokens,
the dark set, the type scale and the motion tokens at the top of this page's
stylesheet are copied from the top of `sna-master-hub/index.html`, and its
README's "How it looks" has the rules. Change a token there, change it here.

- **One type scale**, 11 · 12 · 13 · 14 · 16 · 18 · 22 · 28 · 40px, nothing
  under 11px. Fraunces for titles, Hanken Grotesk for everything else (its
  figures are tabular, so there is no monospace). All caps only on tiny
  section labels. Secondary text is `--ink-soft`; `--ink-faint` is decoration.
- **Cards separate from the paper by fill**, with no outline, no shadow and no
  coloured stripe down the side. A state is a tint (`--bad-bg`, `--warn-bg`,
  `--good-bg`), not a border.
- **Buttons are filled**: grey (`.form-btn`), one ink `.primary` per view (the
  week card's first thing to do), plain tinted `.ghost` for quiet ones.
  Segmented controls (Team/Rep, campaigns, versions, categories) are a
  recessed track with a raised segment.
- **The squares are the hub's marks**: the standards heatmap and strip, the
  check-in history and the group-call squares use `--mark-call`,
  `--mark-open`, `--mark-missed`, `--mark-off`, the same colours as the hub's
  boards in both themes. Skill levels use `--accent` / `--warn` / `--good` /
  `--ink`, so they follow the theme too.
- **Dark mode follows the device** (`prefers-color-scheme`, screen only), the
  same switch the hub uses, so the frame and the hub around it always match.
  Printing is always the light page. With `?embed=1` the page is transparent
  and has no side padding, so it sits on the hub's own paper and lines up
  with the hub's edges.
- **44pt on touch.** Reps open their link on a phone: buttons, segments,
  fields and the small arrows and stars take a 44pt tap. The ten rating
  buttons share the phone's width, so they get 44pt of height and the whole
  row across.
- The masthead and the Save bar are the hub's dark cover in both themes: a
  blurred material with a hairline edge.
