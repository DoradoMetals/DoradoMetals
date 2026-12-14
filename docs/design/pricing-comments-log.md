# Pricing file — comment worker log

Figma file **Pricing** `FdBKQiTCRJNS3uJeD1n5zd`, pages `Spots` (`0:1`) and
`Rates` (`6:1934`). One line per change. Appended by the looping comment
worker; never committed by it.

Jacob's standing context (2026-10-07): Rates and Spots are one admin page
called **Pricing** in the main nav, with `Rates · Spots` as the chips under the
title. Screens here take the Admin Header with the **Pricing** tab active and
the matching chip selected, once the library republishes the five-tab set
(Orders, Inventory, Pool, People, Pricing).

---

## 2026-10-07 — first pass

- **Orphan audit, both pages.** 702 instances walked (Spots 287, Rates 415);
  every one resolves a main. 35 distinct mains: 20 healthy library components,
  **15 orphaned**. An orphan here is a main with `parent === null` whose key
  also fails `importComponentSetByKeyAsync` / `importComponentByKeyAsync` — the
  local components of the old Orders and Rates files, carried in by the paste
  as unparented `remote` nodes with no library behind them. 165 instances sit
  on them.

  | orphan main | kind | instances | pages |
  |---|---|---|---|
  | `Page Header` | COMPONENT | 15 | Spots, Rates |
  | `Spot Metal Card` | SET | 16 | Spots |
  | `Spot Metal Card / Mobile` | SET | 8 | Spots |
  | `Lock Row` | SET | 16 | Spots |
  | `Lock Row / Mobile` | SET | 8 | Spots |
  | `Spot Locks` | SET | 4 | Spots |
  | `Manual override` | SET | 2 | Spots |
  | `Feed Notice` | SET | 2 | Spots |
  | `Rate Purity Row` | SET | 40 | Rates |
  | `Rate Tier Row` | SET | 24 | Rates |
  | `Bullion Rate Row` | SET | 10 | Rates |
  | `Rate Metal Card` | SET | 8 | Rates |
  | `Rate Metal Card / Mobile` | SET | 8 | Rates |
  | `Rate History` | SET | 2 | Rates |
  | `Bullion Rate Card` | SET | 2 | Rates |

  Healthy library mains (no action): Header, Logo/Symbol, Link, Avatar,
  Breadcrumb, Chip, Badge, Button, Icon Button, Input, Datepicker, Calendar,
  Calendar Day, Select (wears Popover Field), Chart / Sparkline, chevron-right,
  chevron-down, badge-alert, search, x.

- **Rebuild 1 of 15 — `Feed Notice`.** Created page `Components` `9:1934`,
  cloned the unparented set to `9:1935` (`Intent=Danger` / `Intent=Warning`),
  `swapComponent`ed both instances (`1:570` Danger on `Admin / Spots — Feed
  stale`, `1:581` Warning on `Admin / Spots — Manual override active`). Diff
  before/after: size `1376x56` unchanged on both, position unchanged, variant
  property unchanged, all six text overrides identical. PNG renders of
  `1:566` and `1:577` are byte-identical before and after (82,600 and 92,992
  bytes). Both instances now resolve a local main parented to `Components`.

## 2026-10-07 — comment pass 1 (three threads)

- **1957553405 "Probably needs to use our admin header component."** Swapped the
  local `Page Header` for the library **Admin Header** on all 15 screens —
  desktop `730:8`, mobile `734:269`. Title `Pricing`, breadcrumb
  `Admin › Pricing › Spots|Rates` (desktop only; mobile keeps breadcrumb off),
  chips `Rates · Spots` with the page's own chip active, search / action /
  toolbar / radio / selects off. The published tab set is still the six-tab one,
  so `Spots` / `Rates` is left active per page. Flagged to Jacob: the mobile tab
  strip scrolls and the active tab sits off-screen at 358px, and the Rates
  screens now carry four chips with two selected at once.

- **1957553139 spot sources + "this page is now Pricing".** Drawn. New feature
  components: `Spot Sources` `17:1965` + `Spot Source Row` `17:1935`,
  `Spot Sources / Mobile` `30:3429` + `Spot Source Row / Mobile` `30:3404`, and
  the `Source adjustment` editor `25:2901` (`Layout=Desktop / Mobile`). The card
  carries a **global adjustment row above the list**, then one row per source
  (nFusion live, Kitco standby, LBMA off) with last tick and the adjustment as a
  **signed** value; live/stale is plain text in rows, the badge sits only on the
  title row. The editor follows the Manual override pattern — a **Switch** to
  enable, an amount **Input** per side with a trailing `%`, and a **Select** for
  direction (`Back` / `Up`), plus reason and expiry. No radio icons. Placed on
  all four desktop and all three mobile Spots screens; new screens
  `20:2179` (desktop) and `28:3265` (mobile). Asked Jacob whether the adjustment
  is dollars, percent or either.

- **1957553681 "componentize at feature level".** Orphan rebuilds, clone onto
  the Components page then `swapComponent` every instance, text / size / variant
  diffed clean each time: `Spot Metal Card` `31:7599` (20 instances),
  `Spot Metal Card / Mobile` `31:8240` (12), `Lock Row` `31:8653` (20),
  `Lock Row / Mobile` `31:8914` (12). Nine orphans left, one per quiet cycle:
  Spot Locks, Manual override, Rate Metal Card (+ Mobile), Rate Purity Row,
  Rate Tier Row, Bullion Rate Card, Bullion Rate Row, Rate History.
  `Page Header` left the list — no screen uses it now.

- **Mobile clipping sweep.** 7 mobile screens, 666 text nodes, **1** clipped —
  the Reason value in the mobile Source adjustment sheet wrapped past its
  fixed 44px input box; shortened to `Feed is jumpy today`. Re-swept clean.

- **Quiet cycle rebuild — `Spot Locks`.** Cloned to `32:7521` on the Components
  page; its 8 nested `Lock Row` sub-instances repointed at the rebuilt
  `Lock Row` `31:8653` first, then all 5 page instances swapped. Text, size and
  variant identical, and the render of `1:556` is byte-identical to the
  pre-rebuild image. Eight orphans left: Manual override, Rate Metal Card
  (+ Mobile), Rate Purity Row, Rate Tier Row, Bullion Rate Card, Bullion Rate
  Row, Rate History.

- **Quiet cycle rebuild — `Manual override`.** Cloned to `33:7613`
  (`Layout=Desktop / Mobile`); both instances swapped (`1:599` on
  `Admin / Spots — Manual override dialog`, `1:649` on the mobile twin), with
  absolute positioning preserved across the swap. Text, size, position and
  variant identical. Seven orphans left, all on the Rates page: Rate Metal Card
  (+ Mobile), Rate Purity Row, Rate Tier Row, Bullion Rate Card, Bullion Rate
  Row, Rate History.

- **Quiet cycle rebuild — `Rate Purity Row`.** Cloned to `34:7613`
  (`Mode=ReadOnly / Editing / Error`); all **40** instances swapped, text, size
  and variant identical, and the render of `6:2429` is byte-identical to the
  pre-rebuild image. Fill/hug check: the row is `Purity label` FILL plus four
  FIXED columns (160/200/200/200) — one fill, no both-fixed pair, so the house
  rule already holds. Six orphans left: Rate Tier Row, Bullion Rate Row,
  Rate Metal Card (+ Mobile), Bullion Rate Card, Rate History.

- **Quiet cycle rebuild — `Rate Tier Row`.** Cloned to `35:7418`
  (`Mode=ReadOnly / Editing`); all **24** instances swapped, text, size and
  variant identical, `6:2429` render byte-identical. Fill/hug check: one FILL
  (`Weight break`) plus four FIXED — rule holds. Five orphans left:
  Bullion Rate Row, Rate Metal Card (+ Mobile), Bullion Rate Card, Rate History.

- **Quiet cycle rebuild — `Bullion Rate Row`.** Cloned to `36:7229`
  (`Mode=ReadOnly / Editing`); all **10** instances swapped, text, size and
  variant identical, `6:2475` render verified. Fill/hug check: one FILL
  (`Product`) plus five FIXED — rule holds. Four orphans left: Rate Metal Card
  (+ Mobile), Bullion Rate Card, Rate History.

- **Quiet cycle rebuild — `Rate Metal Card`.** Cloned to `37:7135`
  (`State=ReadOnly / Editing / Error`); **24** nested `Rate Purity Row` and
  `Rate Tier Row` sub-instances repointed at the rebuilt mains first, then all
  **8** page instances swapped. Text, size and variant identical, `6:2429`
  render byte-identical. Three orphans left: Rate Metal Card / Mobile,
  Bullion Rate Card, Rate History.

- **Quiet cycle rebuild — `Rate Metal Card / Mobile`.** Cloned to `38:7519`
  (`State=ReadOnly / Editing / Error`); all **8** instances swapped, text, size
  and variant identical, `6:2486` render verified. It builds its rows inline
  rather than from `Rate Purity Row`, so nothing nested needed repointing — the
  eight sub-instances flagged by the probe are healthy library Badge / Button /
  Input mains, which legitimately read `parent === null`. Two orphans left:
  Bullion Rate Card, Rate History.

- **Quiet cycle rebuild — `Bullion Rate Card` and `Rate History`.** Cloned to
  `39:7519` (`State=ReadOnly / Editing`, 10 nested `Bullion Rate Row`
  sub-instances repointed) and `39:8493` (`Layout=Desktop / Mobile`); 2
  instances each, all diffed clean. **Orphan count is now zero** — a full
  re-audit across both pages resolved every instance with no unreachable main.

## 2026-10-07 — Components page removed

Jacob dropped the idea of a Components page, so the rebuilt components moved to
sections on the page that owns them. Page moves keep node ids, so instances and
pinned comments survive untouched.

- **`Components · Spots`** `41:4466` on the Spots page, 1616x5657, sitting above
  the screens at `y = -5957`. Twelve components: Spot Metal Card, Spot Metal
  Card / Mobile, Spot Sources, Spot Source Row, Spot Sources / Mobile, Spot
  Source Row / Mobile, Spot Locks, Lock Row, Lock Row / Mobile, Feed Notice,
  Manual override, Source adjustment.
- **`Components · Rates`** `41:7746` on the Rates page, 1616x6125, at
  `y = -6425`. Seven components: Rate Metal Card, Rate Metal Card / Mobile,
  Rate Purity Row, Rate Tier Row, Bullion Rate Card, Bullion Rate Row,
  Rate History.
- Page `9:1934` was empty afterwards and is **deleted**. The file is two pages,
  `Spots` and `Rates`.
- Verified: Spots 743 instances / 36 distinct mains / **0 broken**; Rates 616
  instances / 23 distinct mains / **0 broken**; every local main now reports its
  section as its parent. Renders of `1:556` and `6:2429` are byte-identical to
  the pre-teardown images.

## 2026-10-07 — comment pass 2

- **1957581385 dialog fixes.** `Save adjustment` went Primary/Warning →
  **Primary/Neutral**. The Datepicker was FIXED at its natural 342 inside a 432
  column; set to **FILL** on both variants. Mobile was a plain Input only
  because the old note assumed Slim could not fit 318 — true while FIXED, false
  at FILL — so mobile now carries the real Datepicker and the note is deleted.

- **1957582473 + 1957583014 — overrides are adjustments.** One concept now.
  `Source adjustment` renamed **`Adjustment`** `25:2901` and given a second axis:
  `Expiry = Custom | Market open`. Market open turns on an **Expire at market
  open** Switch and swaps the calendar for the computed line
  `Mon Jun 22, 8:30 AM ET · when the market opens`. Four variants. Screens
  `1:588` / `1:624` are *Adjustment, market closed*; `20:2179` / `28:3265` are
  *Adjustment, custom expiry*. Wording swept: **35** card buttons now read
  `Adjust`, the notice reads `Adjustment active · Gold` with `Clear adjustment`,
  footers read `Adjusted · Dana · until 17:00`, the page description reads
  `Gold on an adjustment`, and the enable switch reads `Adjustment on`. The
  `Manual override` component is **deleted**. Spots frames renamed to
  `Admin / Pricing — …`.

- **Library republished — five-tab Admin Header.** Overrides for all **17**
  header instances snapshotted to
  `scratchpad/spots/header-overrides-snapshot.json` first, then every instance
  swapped to the fresh mains (6 tabs → 5) and every override re-applied with
  **Pricing** active. Mobile at 358px fits all five tabs, so the off-screen
  active tab reported earlier is resolved.

- **1957583499 — tags show direction only.** `Spot Metal Card` `31:7599` and
  `/ Mobile` `31:8240` now carry `Direction = Up | Down` (Up Success, Down
  Danger); the `Source = Live / Manual / Stale` axis is gone and the Manual
  variant deleted. All **32** card instances moved onto the direction their own
  change figure shows — Platinum reads Down on the live screens. State lives in
  the footer line instead. Flagged back to Jacob: `Chart / Sparkline` has no
  direction property, so a Down card still draws a rising green line — a library
  change, offered to hand over.

- **1957585427 — metal filter row.** Toolbar enabled below the header title
  block on all **8** Spots screens. `Sort by` and `Status` off via their
  booleans; `Reset`, the duplicate `Metal` select and `Assigned to` hidden as
  instance overrides (no booleans exist). Count line corrected to
  `4 metals · 3 sources`. Mobile chips hug with centred labels and the emptied
  `Filters` frame is hidden. **Blocked in the library:** `Toolbar > Radio >
  Options` holds exactly two Radio Chips and an instance cannot add children, so
  only `All metals` and `Gold` can show. Pinned on `Admin Header` `730:8` in
  Themes and Components (comment `1957595477`) asking for five chips, and told
  Jacob. Rates screens untouched pending his call.

- **Pin discipline.** Before acting, hit-tested `1957585427`'s
  `node_offset 478,232` on `1:556`: it lands on `Admin Header > Head > Title
  row`, confirming "below this one" means the toolbar row.

## 2026-10-07 — comment pass 3

- **1957595768 "calendar got fucked"** — Jacob was right, two faults, both mine.
  1. Adding the `Expiry` axis appended the two Market-open variants at the **same
     x,y** as the Custom ones, so the set held four variants stacked in pairs and
     the calendars overlapped and clipped. Laid out as a 2x2 grid, set resized
     `938x786 → 998x1572`, and `Components · Spots` re-flowed (11 members,
     `1616x5537`, zero overlaps).
  2. `Expires at`, `Expire at market open` and `Adjustment on` were all **clones
     of one text node**, so every instance resolved the three to a single
     override slot and rendered all three as "Adjustment on". Freshly created
     instances showed it too, which proved it was structural rather than stale
     overrides. Rebuilt the two cloned labels with `figma.createText()`, copying
     fontName / size / lineHeight / letterSpacing / case / alignment and
     re-binding the colour variable on the paint
     (`figma.variables.setBoundVariableForPaint`), then re-made the four dialog
     instances. All four variants and all four screens verified.

  **Lesson for this file:** `.clone()` of a TEXT node inside a component yields a
  node that instances cannot address separately — every cloned label collapses
  onto the source's override slot. Audit `Spot Sources`, `Spot Source Row` and
  their mobile twins for the same pattern.

  Also learned: the REST comments API refuses a reply to a reply (reply to the
  top-level thread id), and rate-limits bursts of posts with HTTP 429.

- **Quiet-cycle audit after the clone bug.** Instantiated every variant of all
  18 local feature components on both pages and checked whether two distinct
  main text nodes resolve to the same instance node id. **All clean** — the
  `Adjustment` set was the only component with collapsed labels.
- **Full clipping re-sweep.** 17 screens; 16 clean, 1 clipped — the mobile
  market-closed eyebrow overflowed by 30px; shortened to
  `Gold · market closed · last bid $2,411.20`. Re-swept: **0 clipped**. Every
  screen's frame height also fits its content.
- **Rates screens renamed** to the Pricing naming (9 frames), matching the Spots
  side: `Admin / Pricing — Rates, scrap`, `… scrap editing`, `… error on save`,
  `… history open`, `… bullion`, plus the four mobile twins.

- **Sparkline handed to the library.** Pinned on `Chart / Sparkline` `140:968`
  in Themes and Components (comment `1957606362`) asking for a
  `Direction = Up / Down` axis, quoting Jacob's tag note — the direction tag now
  puts a red `Down` badge beside a rising green line on 24 instances. Replied
  `🤖 Handed to the library worker` on `1957583499`. Nothing in the library was
  edited.
- **Note frames refreshed.** `Spots · note` `1:552` → `Pricing · Spots note` and
  `Rates · note` `6:2425` → `Pricing · Rates note`, both retitled
  `Pricing · … (2026-10-07)` and rewritten to describe the current design —
  direction-only tags, state in the footer, adjustments replacing the manual
  override, sources and the filter row. Neither overflows its frame.

### Still waiting on Jacob

1. Is the adjustment a dollar amount, a percent, or either? (drawn as percent)
2. Where do `Scrap` / `Bullion` live now that `Rates` / `Spots` are the chip
   pair? The Rates screens currently show four chips with two selected.
3. Does the Rates page want the same metal filter row, and should the chips be
   `All` plus the four metals or just the four?

### Blocked in the library

- `Admin Header` `Toolbar > Radio > Options` holds exactly two Radio Chips, so
  the metal filter can only show `All metals` and `Gold` (pin `1957595477`).
- `Chart / Sparkline` has no direction (pin `1957606362`).

## 2026-10-07 — comment pass 4

All three pins hit-tested against their target's children before acting.

- **1957614101 `icon color worng`** — pin `9:1935 @ 21,148` → `Feed Notice >
  Intent=Warning > Icon`. Both variants were wrong: the `badge-alert` vector
  carried a hard-coded `rgb(0,0,0)` stroke, and the Danger one only read as red
  because the red wash hid it. Bound Danger → `text/danger`, Warning →
  `text/warning` (library keys `387e1506…` and `b8110926…`), and moved the
  Warning title off `text/default` onto `text/warning` so the pair matches the
  Danger variant.
- **1957614251 `extra button?`** — pin `31:8914 @ 316,90` → `State=Default >
  Action > Unlock`. It was an extra *line*: the lone Unlock link had a
  full-width action row to itself, three stacked lines per locked order.
  Unlock now sits on the meta line (text FILL, button HUG) and the `Action`
  frame is gone. Row **102 → 78**. Same fold applied to
  `Spot Source Row / Mobile` `30:3404`, built by cloning this row and carrying
  the same shape — card **551 → 455**. All 12 + 16 instances kept their text.
- **1957614467 `Looks clunky`** — pin `31:8914 @ 456,69` → `State=Confirming`,
  landing on the warning line. Four stacked lines; dropped `Locked … by Dana`,
  leaving name and price, the warning, then Cancel + Unlock right-aligned.
  **126 → 102**. Unlock stays Primary/Danger SM per the destructive-confirm
  rule. Offered the warning line as the next cut if still heavy.
- Mobile screens resized to the shrunken content (2484 → 2300), dialogs and
  scrims recentred. Full re-sweep: **0 clipped** across both pages.

## 2026-10-07 — comment pass 5

Every pin hit-tested before acting.

- **1957614993 `Spacing off here`** → `Spot Locks > State=Confirming > Body >
  PO-2478` row. Default rows were 32 and Confirming 40 with the card body at
  gap 0. Both `Lock Row` variants are now a fixed **40** with content centred,
  and the body has an **8px** row gap.
- **1957615129 `randomly picking styling`** → the same Confirming body, between
  a confirming row and a resting one. There was no system: a bare red text link
  at rest beside a solid red pill on confirm. Now one escalation — every resting
  row carries the same **Secondary/Neutral** `Unlock`, and the confirming row
  escalates to `Cancel` (Secondary/Neutral) + `Unlock` (**Primary/Danger** SM).
  Offered the inverse if he prefers a tertiary link at rest.
- **1957615293 + 1957615592 `trend red if down` / `justify the ask`** → the
  `Series` vector inside the Down card's sparkline. Bound the stroke to
  `text/danger` on Down and `text/success` on Up, and **flipped the instance
  vertically** so it falls. No library change was needed after all — the pin on
  `Chart / Sparkline` stands only because per-variant flipping is a workaround.
  `Stats` is now **space-between**, Bid hugging left, Ask hugging right and
  right-aligned. Both card sets, 32 instances.
- **1957616626 `Empty frame?`** → real bug. When the components moved off the
  deleted Components page I positioned them in **page** coordinates, but a
  section's children are positioned **relative to the section**, so all 11
  members landed ~5,700px above the box and the section rectangle was empty.
  The renders still looked right, which is why the overlap check missed it.
  Both sections re-flowed with relative coordinates and every member verified
  inside its bounds: Spots `1616x5417` / 11, Rates `1616x6125` / 7.
- **1957617302 `don't show that section`** → the `Gold` radio chip in the header
  toolbar. Toolbar and radio **off** on all 8 Spots screens; header back to
  156 / 176. Withdrew the five-chip request on the library pin `1957595477`.
- **1957617383 `Good`** → the feed notice on the stale screen. Acknowledged, no
  change.
- **1957618125 sources become a per-metal selection** → drawn at **`90:8066`**,
  beside the live screen. New components `Spot Metal Panel` `89:4019`
  (`Direction = Up / Down`) and `Adjustment Trail Row` `85:3595`. Each metal is
  a full-width panel: metal + direction tag + **Source select** in the title
  row, then bid/ask, change, the metal's adjustment with its `Adjust` action,
  and the **adjustment trail** (who, what, when). Sources list gone; **Spot
  locks removed from the page** (components kept for the order screens). Asked
  where the global adjustment should live now, and whether a separate
  source-settings surface is wanted.

**Clone trap, second occurrence.** Building the panel I again made two labels by
cloning existing text inside the same component, and again the instances
collapsed them onto one override slot — the Bid label rendered the adjustment
summary. Fixed with `figma.createText()` copies. Rule for this file: never
`.clone()` a TEXT node to make a second label inside the same component; build
it with `createText` and copy typography plus the bound colour paint.

- **Quiet-cycle audit after pass 5.** 40 component variants instantiated and
  checked for collapsed override slots — **0 collapsed**. 18 screens swept for
  clipped text — **0 clipped**.

## 2026-10-09 — comment pass 6

- **1959433157 "adjustments are per metal per source. Active source spot per
  metal."** Redrawn at **`97:4943`**. Each metal panel now carries an **active
  source** (the title-row Select, and the list row marked `· active`), with the
  bid, ask and change showing that source's adjusted spot. Beneath it,
  **Adjustments by source** — one row per source with its own bid and ask
  adjustment and its own `Adjust` action, so Gold can run back 0.20% on nFusion
  and back 0.10% on Kitco simultaneously. Platinum is drawn on Kitco so the
  per-metal active source is visible. The trail names the source on every entry.
  New component `Metal Source Adjust Row` `96:3903`; `Spot Metal Panel`
  `89:4019` rebuilt in both Direction variants.
- **Global adjustment dropped.** In this model an adjustment is always a
  (metal, source) pair, so the old sources-card global row has no home. Told
  Jacob, and offered to bring back a global default that every pair inherits if
  he wants one.
- Still open: nowhere to add or configure a source itself. Live screen `1:556`
  untouched pending his call to swap.

- **Reply convention (Jacob, 2026-10-09).** Never write a node id as plain text
  in a Figma comment. Write it as a link —
  `https://www.figma.com/design/<fileKey>/?node-id=<id with the colon as a dash>`
  — placed inside a plain English sentence, immediately after the words it
  belongs to, one link per sentence. Figma comments do not render markdown.
  Applies to library nodes too (`8A73quhBLBqotJlX95jN9j`).

- **1959435183 card figures.** Pin hit-tested to `Stats > Bid > value` on the
  Spot Metal Card. Three of four done: Bid and Ask now stack in a left column
  with each change **directly after its own spot**, and the sparkline moved
  beside the column; every figure is an **Amount** instance from the library
  (`Tag=Body` for the spot, `Tag=Small` for the change, change bound to
  `text/success` / `text/danger`). Applied to `Spot Metal Card`,
  `/ Mobile` and `Spot Metal Panel`. The rework dropped the per-instance value
  overrides, so all **32** card instances were reset with their own metal's
  numbers, choosing up or down figures by each card's Direction variant.
  **Blocked:** trendline steepness — the Series vector sits inside a library
  instance and Figma refuses `vector-data` overrides, so it is a library change.
  Pinned on `Chart / Sparkline` with the exact replacement path and the older
  Direction-axis request folded in.

- **1959437664 "Not the biggest fan of how that looks."** Jacob rejected the
  per-metal panel: the spot cards stay, Sources keeps its own card, an
  adjustment card may sit below it, and an **adjustment log** and **lock log**
  go side by side under that. Rebuilt all five desktop Spots screens to:
  spot cards → Spot sources (unchanged) → **Adjustments** card → **Logs** row.
  New components: `Adjustment Row` `104:4255` and the `Adjustments` card
  `104:4266` (one row per metal and source, with its own bid and ask
  adjustment); `Adjustment Log Row` `104:5276` + `Adjustment Log` `104:5286`
  and `Lock Log Row` `104:5281` + `Lock Log` `104:5376`, both 676 wide so the
  two sit side by side in a 1376 column. The old editable `Spot locks` table is
  off the page; locks are now a log.
  **Deleted** the rejected per-metal proposal screen and the `Spot Metal Panel`
  set, and re-flowed `Components · Spots` (19 members).
  Still open: mobile has none of this yet, and the Sources card's bid/ask adjust
  columns now duplicate the Adjustments card — asked whether to strip them.

## 2026-10-09 — comment pass 7

- **1959439180 change figures.** Dropped the change to Amount `Tag=Micro` and
  put **both treatments on every card** so Jacob can pick: bid reads dollar
  first with the percent in parentheses, ask reads percent first with the
  dollar in parentheses. Component defaults plus all **32** placed instances.
- **1959439919 "separate the components into their own frames".** Pin on the
  Components section. Split `Components · Spots` into four nested sections:
  **Spots** `107:4279` (3), **Sources** `107:4280` (4), **Adjustments**
  `107:4281` (7), **Spot Locks** `107:4282` (5). All 19 components grouped,
  none loose, every member verified inside its section. Offered the same for
  `Components · Rates`.
  **Mistake:** I wrote the four section links from memory before reading the
  real ids and they were wrong; posted a correction. Rule for this file: read
  the node id back out of Figma before putting it in a link.
- **1959438694 locks need two types.** `Lock Row` compressed seven columns to
  five — order, metal, locked spot as one cell, locked as one cell, action —
  and its axis is now `State = Open | Confirming | Settled`. Settled carries no
  action, just the word, so a paid-out order reads as a log line. Card shows
  both types together. Mobile row gained the same three states, and the mobile
  locks list became a real component `Spot Locks / Mobile` `111:4282` instead of
  a loose frame; its actions now match the desktop escalation.
  **Asked Jacob:** the Lock log and the actionable Locks card would both sit on
  Spots and show the same locks — which one belongs here?

### Standing rules picked up tonight
- Never delete a screen or component without Jacob's explicit word; park a
  rejected direction off-canvas with a note instead.
- Node ids in Figma replies go as links inside plain English sentences, one per
  sentence, never raw. Read the id from Figma first.

- **Quiet cycle — mobile versions of the new cards.** Built from the mobile
  chassis, build-beside-and-swap: `Adjustment Row / Mobile` `113:4289`,
  `Adjustment Log Row / Mobile` `113:4304`, `Lock Log Row / Mobile` `113:4314`,
  and the cards `Adjustments / Mobile` `113:4324`, `Adjustment Log / Mobile`
  `113:4417`, `Lock Log / Mobile` `113:4496`. All three mobile Spots screens
  now mirror desktop — spot cards, Sources, Adjustments, then the two logs
  **stacked** rather than side by side — and the loose `Spot locks` frame is
  off those screens. Sweep: **0 clipped** at 390. Components sections re-flowed;
  Adjustments now holds 11 members and Spot Locks 8.

- **Sparkline Direction adopted.** The library published a `Direction = Up /
  Down` axis on `Chart / Sparkline`, so every card sparkline is now driven from
  its card's own Direction variant and my per-instance vertical flips are
  removed — **0 flips remain**, 23 instances on `Direction=Up` and 13 on
  `Direction=Down`, verified by render (a Down card draws a genuinely falling
  line). Stroke stays bound to `text/success` / `text/danger`. The steeper path
  (travel 20 → 36 over the same 112) is in the library but not yet published
  into this file; nothing more to request.

## 2026-10-09 — API audit pass (docs/design/api-gaps-pricing.md §2–§3)

Applied every §2 item classed **small**; skipped the one **overhaul**; held two
pending §3 answers. Snapshots of all eight touched surfaces written to
`scratchpad/spots/audit-before/` first.

**Applied (18).**
- (b) adjustment-active screen now shows Gold's *adjusted* bid/ask.
- (c) Platinum made consistent: Kitco serves it on Sources, Kitco is its active
  source, and the Platinum · Kitco row exists.
- (d) `Scope` reduced to one vocabulary, `Active` / `Dormant`; source status
  stays on Sources.
- (e) badge counts adjustments that exist (**5**), and mobile lists the same
  eight pairs as desktop.
- (f) global adjustment row and the bid/ask adjust columns removed from Sources
  (coordinator rulings 2 and 4); Sources is now Source · Status · Last tick ·
  Metals · enabled Switch.
- (g) **Active source Select added per metal group header** in the Adjustments
  card (coordinator ruling 3) — the control existed nowhere before.
- (h)(i) lock states moved to **Unlocked · Locked · Finalized** per
  `statuses.md`; `Unlock` only on Locked (coordinator ruling 1). This removed
  the in-place Confirming step — flagged to Jacob.
- (k) Lock log badge counts **events**, desktop and mobile.
- (l) stale screen carries the live figures and directions; arithmetic errors
  fixed across all **32** cards (Platinum was 0.50% where 12.10/978.30 = 1.24%).
- (m) `Weight tiers · rates.rates` → `Weight tiers`.
- (n) history drawer scope reads `All metals · last 30 days`.
- (o)(q) `Top rate` and `Applies to` columns dropped from the tier row.
- (t) Rates header is one chip row plus a `View` Select for Scrap / Bullion.

**Skipped — overhaul (a).** An adjustment changes the admin screen and nothing
else: only `get_all.sql` reads the override, all five pricing statements join
the raw table, and the feed writer skips an overridden metal. API work; the
drawing is correct as-is.

**Held pending Jacob.** (r) the Bullion buy column and (s) the per-purity
premium Input, because both depend on §3 Q12 and Q11. (p) kept both `Pay / g`
and `Pay / ozt` on the audit's second option — the endpoint returns both and the
client never multiplies.

**Deviations from the doc, noted in the comment.** Badge reads `5 adjustments`
rather than `5 active`, since `Active` now means a pair's scope.

Posted one pinned comment on the live Spots screen (`1959460628`) covering the
changes, the overhaul and §3 questions 1, 2, 3, 6, 9, 10, 11, 12, 16 with the
default for each. Re-sweep after the pass: **17 screens, 0 clipped**, all frame
heights fitting their content.

- **Confirm step restored as its own axis.** Unlocked / Locked / Finalized is
  what the lock *is*; confirming is what the row's *action* is doing. `Lock Row`
  and `Lock Row / Mobile` now carry `State × Action`, with
  `Action = Rest | Confirming` and Confirming present only on `State=Locked`:
  Rest shows a Secondary/Neutral `Unlock`, Confirming shows the warning line
  plus `Cancel` and a Primary/Danger `Unlock`, and the status text is unchanged
  through the escalation. Four variants per set, laid out in a column —
  **the clone landed on top of its source again**, which is the second time that
  bug has bitten; always re-flow a set after appending a cloned variant. All
  lock row instances re-pointed, **0 unresolved**. Added one line to the pinned
  audit comment saying the confirm step is back.

- **Quiet-cycle audit, now including a stacked-variant check.** Swept 14
  component sets / 58 variants on both pages for variants overlapping each
  other, for collapsed text overrides, and all 17 screens for clipped text.
  Found **one** real overlap — the `Spot Locks` card's `State=Default` sitting
  on top of `State=Confirming`, which predated tonight's work. Laid out and
  re-swept: **0 overlaps, 0 collapsed, 0 clipped**.

### Detectors worth keeping for this file
1. **Collapsed text overrides** — instantiate every variant, flag two TEXT nodes
   sharing one instance node id. Catches `.clone()` of a TEXT inside a
   component.
2. **Stacked variants** — pairwise bounding-box overlap of a set's children.
   Catches `appendChild` of a cloned variant landing on its source.
3. **Clipped text** — compare each TEXT's box against its nearest clipping
   ancestor.
4. **Section containment** — section children are positioned *relative to the
   section*; verify every member sits inside its bounds.

## 2026-10-09 — quiet cycle: mobile catches up with the Sources/Adjustments ruling

No open Jacob thread; newest comment was still bot reply 1959463538. Used the
cycle for the two queued items.

1. **Mobile Adjustments group headers.** `Adjustments / Mobile` (113:4324) had a
   flat list of eight metal-and-source rows while desktop (119:4547) had been
   rebuilt into per-metal groups each carrying the Active source Select. Added
   four group headers (129:5025 Gold, 129:5035 Silver, 129:5045 Platinum,
   129:5055 Palladium): metal name 14 SemiBold on its own line, then an
   "Active source" eyebrow hugging beside a Select filling the rest of the row
   (one fills, one hugs — never both fixed). Active sources match desktop:
   Gold nFusion, Silver nFusion, Platinum Kitco, Palladium nFusion.
   Each row's primary dropped from "Gold · nFusion" to the bare source name,
   since the group header now names the metal. Card 851 -> 1219 tall.
   - *Trap hit:* a freshly created Select instance shows its "Unit" Label slot,
     which the desktop instance hides by override. Hid the Label node on all
     four. Detector note: after `main.createInstance()`, diff the new instance's
     visible children against the donor instance's, not against the main.

2. **Mobile Sources stripped to a pure feed list.** `Spot Source Row / Mobile`
   (30:3404) lost the adjustment figure and the Adjust button; Line 1 is now
   source name + enabled Switch (130:6013, same Switch the desktop row uses),
   Meta is status · last tick · metals. `Spot Sources / Mobile` (30:3429) lost
   the Global adjustment row and its hairline. Three rows: nFusion Live on,
   Kitco Standby on, LBMA Off off. Card 455 -> 314 tall. This completes on
   mobile the ruling already applied to desktop.

3. **Placed instances.** All three mobile screens (1:600, 1:624, 28:3265) picked
   both changes up with no stale overrides — verified by reading every Source,
   Meta, Metal, Value text and every Switch prop out of the placed instances.

4. **Reflow.** Growing the Adjustments card pushed `Components · Spots` into the
   page note and the Draft section. Re-flowed all four nested sections, restacked
   the parent (1648x11414) and moved it so its bottom sits at y=-400.
   - *Pre-existing bug caught by the new sibling-overlap check:* the superseded
     `Adjustments` (104:4266) sat at exactly the same 48,48 as its v2 (119:4547)
     — perfectly stacked, invisible. Fifth detector added: **section sibling
     overlap** (pairwise AABB over a section's direct children), alongside
     collapsed text overrides, stacked variants, clipped text, containment.

Verification: all 8 Spots screens — 0 clipped text, 0 nodes past the frame edge;
all 4 sections — 0 overlaps, 0 out of bounds; page — 0 collisions.
Held still, pending Jacob: Q11 per-purity premium, Q12 Bullion buy column.

### Same cycle — detector sweep over the Rates page, and one detector corrected

Rates page (9 screens, 7 component sets, 17 variants): 0 clipped text, 0 nodes
past a frame edge, 0 sibling overlaps in `Components · Rates`, 0 out of bounds,
0 overlapping variants in any set. Page-level: 0 collisions.

**The collapsed-text-override detector was wrong and is replaced.** The old
version keyed an override "slot" on the last segment of a nested node id
(`I1:561;608:9;609:3` -> `609:3`). Two sibling instances of the same component —
four Amount instances in a card, five tabs in a header — legitimately share that
tail, so it reported 836 collapsed slots on Spots and 576 on Rates, all false.
The real identity is the whole chain, which is unique by construction, so the
id can never detect this bug at all.

Replaced with a **sentinel probe**, which is definitive: instantiate the
component off-canvas, write a unique sentinel into every TEXT in order, read
them all back, and flag any that does not hold its own sentinel — a shared slot
shows up as an earlier text carrying a later text's value. Delete the probes in
the same call. Result: 41 Spots components / 608 text slots and 17 Rates
components / 478 text slots, **0 collapsed overrides**, 0 strays left behind.
This is the check that would have caught both the "Adjustment on" dialog and
the Spot Metal Panel Bid-label bug on the pass that created them.

Standing detectors for this file are now: sentinel text-override probe; stacked
variants; clipped text; section containment; section sibling overlap.

### Same cycle — cross-screen fact sweep found two real bugs

Read the Sources and Adjustments cards out of all eight Spots screens and
compared them. All eight agreed with each other, which is what the sweep was
checking — but agreeing on a contradiction is still a contradiction.

**1. Sources contradicted Adjustments.** Sources said nFusion serves
"Gold · Silver · Palladium" and Kitco serves "Platinum", while the Adjustments
card carries eight metal-and-source pairs including Platinum·nFusion,
Gold·Kitco, Silver·Kitco and Palladium·Kitco. A feed that does not serve a
metal cannot have an adjustment against that metal, so five of the eight rows
asserted something Sources denied. I had half-fixed this in the audit pass
(making Platinum consistent) and left the rest.

Resolved by separating the two facts that had been conflated in one column:
*what a feed serves* (both nFusion and Kitco serve all four; LBMA is off and
serves none) now lives in the Metals column, and *which feed is authoritative
for a metal* lives only in the Adjustments group header's Active source Select.
Kitco stays Standby — a standby feed is still polled, still ticks, and can
still be the chosen source for one metal; that is not a contradiction.
Desktop lists the four metals, mobile reads "all four metals" to fit 326.
Four text writes covered it: both row mains and the two desktop card rows;
every placed instance inherited, no stale overrides anywhere.

**2. The three enabled Switches were colliding.** The desktop Sources body had
`itemSpacing = 0` with 20px rows, which reads fine for text baselines but makes
three 20px pills abut into one blob at the right edge. Only visible in a render
— no detector would have flagged it, since nothing clips or overflows. Set the
body gap to 8, matching the Adjustments card. Card 156 -> 180.

Scanned every component on both pages for the same shape — a zero-gap vertical
stack of two or more instance rows each carrying a pill adornment. **No other
card has it.** That scan is worth keeping as a sixth detector: *zero-gap row
stacks with pill adornments*.

Re-verified after: 4 sections 0 overlaps / 0 out of bounds, parent 1648x11438,
0 page collisions, 8 screens 0 clipped / 0 overflow.

### Same cycle — render review of the live desktop screen

Rendered 1:556 in full, on the principle the Switch collision established: some
bugs only a render shows. Found one.

**The Active source Select sat inside the numeric columns.** The group header
row was SPACE_BETWEEN across the full 1344, so the Select landed at x 1124-1344
— on top of the Ask adjust column (1008-1188) and the Action column
(1204-1344). Scanning the Ask adjust column top to bottom you hit a header, a
Select, two percentages, a Select, two more, and so on. The numbers were fine;
the column was not.

Fixed by packing the group header left (MIN, gap 16) so the metal name and its
Select both live inside the Source column (0-560), leaving Scope, Bid adjust,
Ask adjust and Action clean from header to last row. Then gave the metal label
a fixed 100 width so all four Selects start at the same x (199) instead of
ragging with the name length — Gold 135, Silver 143, Platinum 168, Palladium
175 before.

Verified all five desktop screens inherited: 4 Selects each, all at x 215,
values nFusion / nFusion / Kitco / nFusion. Sections reflowed, parent 1648x11438,
0 collisions, 8 screens 0 clipped / 0 overflow.

Note for the next pass: the mobile group header already stacks label over
Select, so it never had this problem — the desktop table was the only place
where a control could drift into a numeric column.

### Same cycle — render review of the Rates page found an arithmetic contradiction

Rendered 6:2429. Two defects, both invisible to every structural detector.

**1. The scrap Pay columns ignored the Premium column beside them.** Solving
backwards: every Gold row's Pay/ozt equalled spot x purity x 0.908 — one flat
factor — while the Premium column read 88, 90, 91, 92, 92. Four of five rows
contradicted the number sitting two columns to their left. Silver was worse:
Pay/ozt equalled spot x purity with no premium applied at all, on all five rows.
The Pay/g to Pay/ozt relationship was right throughout (/31.1035); only the
premium was dropped.

Recomputed all ten rows as `bid x purity x premium`, using the Spots page bid
(Gold 2411.20, Silver 28.94) so the two pages agree on spot:

| | purity | premium | Pay / g | Pay / ozt |
|---|---|---|---|---|
| 10K | 41.7% | 88 | $28.45 | $884.81 |
| 14K | 58.5% | 90 | $40.82 | $1,269.50 |
| 18K | 75.0% | 91 | $52.91 | $1,645.64 |
| 22K | 91.7% | 92 | $65.40 | $2,034.18 |
| 24K | 99.9% | 92 | $71.25 | $2,216.09 |
| .999 fine | 99.9% | 80 | $0.74 | $23.13 |
| Sterling .925 | 92.5% | 78 | $0.67 | $20.88 |
| Coin .900 | 90.0% | 77 | $0.64 | $20.06 |
| .958 Britannia | 95.8% | 79 | $0.70 | $21.90 |
| Scrap mixed | 80.0% | 74 | $0.55 | $17.13 |

**2. Desktop and mobile disagreed on Gold's weight tiers.** Desktop read
90/98, 90/98, 90/98 — three identical rows, which makes the tier concept
pointless — while mobile read 88/96, 90/98, 92/99. Took mobile's as the truth
(a flat tier table is almost certainly the degenerate copy) and wrote it to
desktop. Silver's tiers already agreed on both.

*Trap:* the desktop purity and tier rows are component instances, but the
**mobile** card's rows are plain frames inside the card component, so the first
pass (keyed on instances) silently skipped all four mobile screens and left
desktop and mobile disagreeing — the exact bug I had just fixed, re-created by
the fix. Caught it by diffing desktop against mobile row by row rather than
trusting the write count. 138 writes desktop, then 55 more mobile.

Verified: every purity row and tier row now carries identical values on all
eight screens that show them. The one deliberate difference is 6:2451 and
6:2518, the error-on-save screens, where 14K reads 190% with "Must be between
50 and 150." and the Pay figures hold the last good value — correct, since an
invalid input should not produce a priced preview.

**Left alone, and flagged instead:** the Bullion card prices from its own spot
(Gold ~2415.80, Silver ~29.51 against the Spots page's 2411.20 and 28.94). It
is internally consistent, the drift is ~0.2%, and ruling Q12 may delete the buy
column entirely, so changing it now may be wasted. One row does not reconcile
under any reading: 90% junk silver at $1 face, buy 96%, $21.23 — that implies
0.749 ozt of silver per dollar face, where the standard content is 0.715.
Asked rather than guessed.

### Same cycle — render review of Spot Locks found the confirm fix was half done

Rendered the Lock Row set. The four variants laid out correctly, but **there was
no status column at all**. Reading the structure confirmed it: the row was
Order | Metal | Locked spot | Locked | Action, and the word "Finalized" lived
*inside the Action frame*. So:

- Unlocked and Locked rows never showed their status anywhere.
- "Finalized" was drawn as an action, which is exactly the conflation the
  ruling called out ("the three words are the lock's status, the confirm
  escalation is an interaction state of the row's action, not a status").

I had added the Action axis and believed the job done because the axis was
right. It was the other half of the same ruling that was missing, and only the
render showed it.

Fixed on both sets:
- **Desktop** gained a real Status column (120, after Metal) reading Unlocked /
  Locked / Locked / Finalized across the four variants — unchanged between
  Rest and Confirming, which is the point. "Finalized" removed from the Action
  frame; Unlocked and Finalized rows now carry no action at all. Both Spot Locks
  head rows gained the matching Status label (Order shrank 520 -> 384).
- **Mobile** carries the status as the first word of its meta line:
  "Locked · Sep 10, 11:14 by Dana", "Finalized · Sep 9, 16:41 by Jacob". The
  duplicated trailing "Finalized" chip is gone, and the Unlocked variant's
  empty Action frame became a Meta line reading "Unlocked".
- **Unlocked rows**: a lock that does not exist has no locked spot and no
  locked-at time, so both read a bare em-dash now (desktop) and the mobile
  trailing figure likewise — Jacob's never-applies rule.

*Trap, again the same one:* the four placed rows in the mobile Spot Locks card
carried per-instance text overrides, so the main's new wording reached only the
rows that had no override. Two **Finalized** rows were left reading "Locked
Sep 9..." — a status word contradicting the row's own variant. Fixed per row
and verified each against its State property rather than eyeballing the render.

Verified: 8 rows in the desktop card report a Status matching their State; 4
mobile rows likewise. Sections reflowed, Spot Locks 1552x3164, parent
1648x11218, 0 overlaps, 0 collisions.

Noted but not changed: PO-2478's locked silver spot ($28.94 / $29.06) happens
to equal today's live figure, which reads oddly for a Sep 10 lock. It is not
wrong — a snapshot may coincide — so I left it rather than churn.

### Same cycle — a sixth detector, and the market-closed screens contradicted themselves

**New detector: text contradicting its own variant.** The override trap has now
bitten three times (the "Adjustment on" labels, the Sources rows, the Finalized
lock rows), always the same shape — an instance set to one variant value while
its text still says another. Now checkable: for every instance whose main
belongs to a component set, read the set's axis vocabulary from its variant
names, then flag any text containing a *different* value of an axis the
instance has, when it does not also contain its own value.

Ran over both pages: 178 instances with variant axes, **2 hits, both false
positives** — the Adjustment dialog at Expiry=Custom carries a Switch labelled
"Expire at market open", which is correct (a control is labelled with what it
would do, not with the state it is in). Worth remembering as the known
false-positive class. No real contradictions remain, which also confirms the
lock row fix landed.

**Then the render of 1:588 showed the market-closed screens claiming a live
feed.** The dialog said "Gold · market closed", while behind it the page
eyebrow read "Live from the feed · last tick 14s ago", all four cards read
"Live · tick 14s ago", and Sources showed ticks 14 and 9 seconds old. The whole
background was the live screen untouched — the same defect class as the stale
screen in the audit, which I had fixed without checking its sibling.

Fixed on both market-closed screens (1:588 desktop, 1:624 mobile), 14 writes:
eyebrow and all four card footers now read "Market closed · Fri 17:00 ET", and
the Sources last-tick column reads "Fri 17:00 ET". Friday 17:00 because the
dialog already says the market reopens Mon Jun 22 at 8:30 ET.

Deliberately *not* invented: a fourth source status. A feed's connection can be
live while the market is closed — it simply has no new tick — so nFusion stays
Live and Kitco stays Standby, and the closure is carried by the last-tick
figure. Adding a "Closed" status would have been a new word in Jacob's
vocabulary without his say-so.

Verified: 0 texts on either screen still claim a live feed or a seconds-ago
tick; 0 clipped, 0 overflow.

### Same cycle — the feed-stale screen told two stories, and one false alarm

Swept every screen's state wording against its own name. Eight of nine Rates
screens and six of eight Spots screens were consistent. One was not.

**1:566 "Spots, feed stale" claimed both a whole-feed outage and a single stale
metal.** The eyebrow said "Feed stale · last tick 6 min ago" and the banner
"Feed stale · 6 min", implying everything was down; but only the Platinum card
read Stale, the other three read "Live · tick 14s ago", and the Sources card
had nFusion at 14s and Kitco at 9s — nothing stale anywhere in it.

Resolved to the single-metal story, which the cards already told and which the
model now supports: Platinum's active source is Kitco, so a stale Kitco affects
Platinum alone. Eyebrow and banner now name Platinum, the banner body reads
"Kitco last ticked 14:02. Orders still price Platinum from the last good tick.",
and Kitco's last tick in Sources reads 6 min ago. Four writes. Every surface on
the screen now agrees, and the three live metals are live because their source
nFusion is.

**The false alarm, worth recording.** Rendering the notice node *on its own*
showed "Retry now" as near-invisible dark-on-pink, which looked like a real
contrast bug. It is not: the notice fill is `status/destructive-soft` at 16%
alpha, so exporting the node alone composites it over white instead of over the
dark page. In context it is a dark red band with a white label that reads
fine. Had I "fixed" it, I would have put dark text on a dark band on the real
screen.

**Rule: a node with a translucent fill must be judged in a full-screen render,
never an isolated one.** An isolated export of any node whose background is
alpha-composited is not what the viewer sees.

Still open, asked rather than guessed: on 1:577 Gold's change figure reads
$18.40 (0.76%) beside an *adjusted* bid of $2,406.38 — 0.76% is the move
against the unadjusted $2,411.20. Whether "change today" describes the feed or
the adjusted price is a modelling question, not a drawing one.

*Note to self: the reply 1959497798 said "fourteen of the seventeen were consistent"; the sweep actually found sixteen of seventeen consistent and one not. Understated my own coverage — fold a one-line correction into the next reply rather than posting a standalone one.*

### Same cycle — a seventh detector: every count checked against the rows beneath it

Rendering the error-on-save screen turned up a Silver card subtitled
"4 purities · 3 tiers" above five purity rows. That generalises, so I wrote the
check rather than fixing the one instance: for every card with a numeric claim
— a subtitle count or a badge — count the rows the card actually draws and
compare.

**Rates (16 cards checked, 4 wrong):** the Silver card on all four desktop
screens said 4 purities and drew 5. Mobile already said 5. Corrected on
6:2429, 6:2440, 6:2451 and 6:2462.

**Spots (24 badges checked, 3 wrong):** the mobile Lock log badge said
"5 events" over 4 rows, while desktop drew 5. The missing event was PO-2466,
"Gold · unlocked by Dana, Sep 8 09:10" — and it is the only *unlock* in the
log, so mobile was silently hiding the one event that shows the log is not
just a list of locks. Added to 113:4496 and verified on all three mobile
screens.

The detector also learned something useful about which badges count what:
"3 sources" and "5 events" count rows, while "5 adjustments" counts rows that
carry figures (9 rows drawn, 5 with an actual adjustment — the dash rows are
pairs with no adjustment standing). Both are legitimate, so the check accepts
either reading and only fires when a claim matches neither.

Standing detectors are now seven: sentinel text-override probe; stacked
variants; clipped text; section containment; section sibling overlap; zero-gap
row stacks with pill adornments; text contradicting its own variant; counts
contradicting the rows beneath them.

Re-verified after: 4 sections 0 overlaps / 0 out of bounds, parent 1648x11303,
0 page collisions, all 17 screens 0 clipped / 0 overflow.

### Same cycle — the logs audited against the state they claim to explain

Having found the mobile Lock log short a row, I checked the other log the same
way and then checked both against the state they describe.

**Locked spots were placeholders on two of four rows.** PO-2478's silver lock
read $28.94 / $29.06 and PO-2470's platinum lock read $978.30 / $981.10 —
*exactly* today's live figures, on locks dated Sep 10 and Sep 8. One would be
coincidence; two is data copied off the spot cards. Replaced with plausible
history: silver $28.71 / $28.83 (below today), platinum $991.40 / $994.20
(above today, which also agrees with Platinum's Down badge). Desktop and
mobile both. Check added: no lock row may carry the current live figure for
its metal — now 0.

**The mobile Adjustment log was also a row short** — missing "Gold · Kitco ·
bid back 0.10%", exactly the Lock log defect repeated. Its badge is "Last 30
days" rather than a count, so the count detector could not see it; desktop-vs-
mobile row diffing is what caught it. Added.

**The desktop log was out of date order.** Sep 11, Sep 11, Sep 9, Sep 7, Sep 8
— newest-first until the last two, which were swapped. Both logs now sort
strictly newest-first.

**Two entries recorded only half of what they did.** "Palladium · nFusion ·
bid back 0.25%" and "Gold · Kitco · bid back 0.10%" each sit above a standing
adjustment that moves *both* legs (−0.25/+0.25 and −0.10/+0.10). A log that
records the bid and silently omits the ask misstates what the operator did.
Both now name both legs.

**Cross-check of log against standing state, all five entries:** Gold·nFusion
−0.20/+0.20 matches its entry; Platinum active = Kitco matches Jacob's entry;
Silver·nFusion has no standing adjustment, matching "adjustment cleared";
Palladium·nFusion and Gold·Kitco match their now-complete entries. One standing
adjustment has no entry — Silver·Kitco −0.05/+0.05 — which is consistent with
a 30-day window if it was set earlier. Left alone, noted for Jacob.

Full battery after: 4 sections 0 overlaps / 0 out of bounds, parent
1648x11388, 0 collisions, 14 component sets 0 variant overlaps, 17 screens
0 clipped / 0 overflow.

### Reporting cadence changed

Nine consecutive bot replies now sit on the audit thread with no response, and
the timestamps say it is past 02:30 for Jacob. Posting a comment every five
minutes builds a wall he has to read backwards. From here the work and the log
continue at the same rate, but Figma comments are batched: I post when
something needs his decision, or one consolidated note when he next appears.
Nothing is withheld, only grouped.

### Same cycle — eighth detector: desktop and mobile must assert the same facts

The missing mobile log rows were found by diffing mobile against desktop by
hand, twice. Generalised it: for each paired card, extract the distinctive
tokens from all its text — order ids, source names, metals, timestamps, signed
percentages, money, status words — and diff the two sets. Anything present on
one side and absent on the other is either a deliberate abbreviation or a lost
fact, and the check forces that question to be answered.

Five pairs. Four identical. One real gap and one deliberate difference:

**Lost fact (fixed):** the mobile Spot Locks card showed only the bid leg of
each lock ($2,402.10) where desktop showed both ($2,402.10 / $2,403.60). A
lock locks both sides, so mobile was dropping half of what the row is *for*.
Measured first — the widest row needs 248 of 326 with both legs — then applied
to all four rows and the three non-empty variant defaults. 0 clipped.

**Deliberate (kept, with a warning):** mobile Sources says "all four metals"
where desktop lists Gold · Silver · Platinum · Palladium. Correct today, and
right for the width. But it is only correct *while* both feeds serve all four:
the day Kitco serves two, that string silently becomes a lie, because it is a
summary rather than the data. Recorded as a latent trap, not a bug.

*Also learned:* the first run of this check reported the Lock log as differing
on "Locked"/"Unlocked", which was my regex being case-sensitive against
desktop's "Gold · locked by Dana" and mobile's "Locked by Dana". A detector
that reports a phrasing difference as a missing fact wastes a cycle; it folds
case now.

After: 5 pairs, 4 identical, 1 differing by the documented abbreviation.

### Same cycle — the rate history contradicted the rates it claims to have produced

A history entry is a claim with a checkable consequence: "X went from a% to b%"
means the card must now read b%. Checked all six entries against the cards.

Four agreed — the three Gold tier changes land on 88, 90 and 92, which is what
the Gold card now reads. **Two did not:**

- "Silver · 0–100 ozt · bullion 112% → 118%" — the card reads 108. 118 is the
  *500+* tier's value, so the entry had borrowed a figure from another row.
- "Silver · 0–100 ozt · scrap 78% → 80%" — the card reads 78. 80 is the
  *100–500* tier's value, the same borrowing one column over.

Rewritten so each entry lands where the card actually is: bullion 104% → 108%,
scrap 76% → 78%. Applied to both screens and the Rate History component itself
(8 writes). Re-check: 10 entries verified against a drawn card, 0 mismatches,
2 skipped because they describe Platinum, which has no card on this view.

**Then the dates.** The Silver card said "updated Sep 11" while the newest
Silver change in the history is Sep 4 — Sep 11 is Gold's date. Derived each
metal's updated date from the history rather than assuming: Gold Sep 11,
Silver Sep 4, Platinum Aug 28. Silver corrected on all eight screens that draw
it. The page eyebrow "updated Sep 11 by Dana" is right, since it names the
newest change overall, which is Gold's by Dana.

Worth noting what this class of bug looks like: every wrong figure was a real
figure from a neighbouring row or column. Nothing was invented — values were
*borrowed*, which is why they all look plausible in isolation and only fail
when checked against the thing they refer to.

Rates after: 9 screens 0 clipped / 0 overflow, Components · Rates 0 overlaps.

### Same cycle — the Adjustment dialog never said what it was adjusting

Rendered all four variants and read every placed instance. Two problems, and
they were mirror images of each other.

**Neither form named the pair.** The component defaults read "nFusion · live
bid $2,411.20 · ask $2,412.80" — the source, no metal. The two market-closed
instances read "Gold · market closed · last bid $2,411.20 · ask $2,412.80" —
the metal, no source. An adjustment is always a (metal, source) pair; that is
the whole model the Adjustments card is built on. So the one dialog where you
commit the adjustment was the only surface that never stated which pair it
applied to, and it omitted a *different half* depending on where you opened it.

All four variants and all four instances now lead with "Gold · nFusion · ".

**Desktop and mobile carried different prose.** The Reason field read "Widen
the spread while the feed is jumpy" on desktop and "Feed is jumpy today" on
mobile — two different example reasons for the same dialog. Aligning them on
the desktop wording clipped the mobile input, so both now read "Feed is jumpy,
widen the spread", which fits at 338 and says the same thing on both.

*Caught by the clipped-text detector on the first attempt*, which is the first
time one of these checks has stopped a change of mine before it shipped rather
than finding an old bug. Worth the note: the detectors earn their keep going
forwards, not only backwards.

Checked while there: the calendar is internally sound — Jun 18 2026 sits under
Thursday and is the selected custom date, Jun 22 is a Monday, which is what
"Mon Jun 22, 8:30 AM ET · when the market opens" claims on the market-open
variant.

After: 4 dialog screens and the component set, 0 clipped.

### Same cycle — the bullion card now prices from the same spot as everything else

Earlier I left the Bullion card alone on the grounds that ruling Q12 may delete
its buy column. That reasoning was half wrong: the **sell** column stays
whatever Q12 decides, and it was pricing from the same wrong spot. So the fix
was never fully contingent on the answer.

The card derived from its own spot — about $2,415.80 for gold and $29.51 for
silver, against the Spots page's $2,411.20 / $2,412.80 and $28.94 / $29.06.
Recomputed all nine reconcilable rows as `bid x premium` for buy and
`ask x premium` for sell, which also fixes the sloppier assumption underneath:
the old figures used one spot for both sides, so the drawn buy/sell gap was the
premium spread alone and ignored the feed's own bid-ask. Gold Eagle goes
$2,512.40 / $2,633.20 to $2,507.65 / $2,629.95; the 100 ozt silver bar
$3,068.80 / $3,245.90 to $3,009.76 / $3,196.60.

**Left untouched on purpose:** 90% junk silver at $1 face, $21.23 / $23.00.
Its silver content per dollar of face value is the open question I put to
Jacob — the standard figure is 0.715 ozt but the drawn number implies 0.749 —
and recomputing it would bury the question under a plausible-looking answer.
One unreconciled row that I have asked about is more honest than ten rows where
one is quietly guessed.

Verified: 9 of 10 rows reconcile exactly to the Spots page, 1 skipped by
design, both badges still match their column maxima (Buy 104 · Sell 109,
Buy 118 · Sell 132), 0 clipped.

With this, every money figure on both pages derives from one set of spot
figures, except the single row with an open question against it.

### Same cycle — running every detector at once found what running them one at a time had not

Ran all eight detectors across both pages in a single pass to record a baseline.
The section checks, which I had only ever pointed at the two Components
sections, fired on **Jacob's own Draft sections** — the ones holding the
screens.

- **2 overlaps:** the live desktop Spots screen sat on top of two mobile
  screens. The desktop row starts at y=100 and the mobile row at y=1400, but
  desktop screens are 1667-1771 tall, so they have been running through the
  mobile row.
- **8 members outside their section:** every mobile screen on both pages
  (they are 3833 and 2427 tall from y=1400/1700, well past section heights of
  3254 and 4030), plus the custom-expiry desktop screen whose right edge at
  8100 exceeded the 6560 section.

**This was pre-existing, not damage from this session** — at their original
1667 the desktop screens already crossed y=1400 — but my changes added 100px
to two of them and 29px to the mobile ones, so I made it worse. I checked that
before writing it down, because "I broke it" and "I inherited it" lead to
different conversations with Jacob.

Fixed by laying both sections out properly: desktop row at y=100 on a 1640
pitch, mobile row below the tallest desktop screen with a 200 gap, sections
resized to contain everything. Spots 6560x3254 -> 8200x6004, Rates
8200x4030 -> 8200x4407. Two strays pulled into line: the custom-expiry desktop
screen was at y=500 while its four peers were at y=100, and its mobile twin was
at y=1800 while the others were at 1400.

**These are Jacob's frames, so the position changes need flagging to him.** I
moved no content and resized no screen — only where they sit on the canvas,
and only to stop them overlapping. Noted for the consolidated comment, with an
offer to put the two strays back if the offsets were deliberate.

The lesson is about the detectors rather than the bug: I had been running the
section checks against the sections I had built, not against every section in
the file. A check pointed only at your own work is not a check.

**CLEAN BASELINE 2026-10-09**
- 17 screens: 0 clipped text, 0 nodes past a frame edge
- 14 component sets: 0 overlapping variants
- 8 sections: 0 sibling overlaps, 0 members outside
- 0 gapless pill stacks
- 178 instances with variant axes: 2 text-vs-variant hits, both the known
  "Expire at market open" Switch-label false positive

### Same cycle — orphan audit re-run after a session of cloning

This file's original failure was 15 orphaned mains after a paste, and tonight I
cloned variants, created instances off remote mains, and duplicated log rows.
Worth re-proving rather than assuming.

Spots: 1,220 instances, 74 distinct mains, 0 unresolved, 0 orphaned.
Rates: 616 instances, 44 distinct mains, 0 unresolved, 0 orphaned.
File: **1,836 instances, 0 unresolved, 0 orphans.**

Instance count is up from the 1,028 recorded at the end of the earlier audit,
which is the five-tab Admin Header, the four Active source Selects, the Status
column, the added log rows and the enabled Switches all landing since.

Orphan test unchanged and still the right one: a main is only an orphan if it
is parentless **and** importing it by key throws. Remote library mains are
legitimately parentless, so the parent check alone would report every library
component in the file as broken.

### Sparkline republish accepted — and the predicted breakage did not happen

Coordinator warned: Chart / Sparkline goes 120x40 -> 120x64, so every Spot
Metal Card sparkline gets 24px taller and card heights move. Snapshotted all 32
cards first (`scratchpad/spots/sparkline-before-snapshot.md`): every card 231
tall, every sparkline 120x44, library main 120x40 at snapshot time.

**The update had in fact already landed** — importing by key returned 120x64
with a 112x56 Series vector. The cards had not moved, because each card main's
sparkline carried an explicit 44 height override that survives a library
update. So the risk was never "cards grow 24px"; it was the opposite — a 56px
climb pinned inside a 44px box, with the vector constrained MIN/MIN so it would
hang below its own frame rather than scale.

Two measurements settled what to do, both taken rather than reasoned:

1. **A nested instance cannot be resized at all.** Resizing the sparkline
   inside a placed *card instance* silently did nothing — three attempts at 64,
   100 and 120 all returned 44. Same family as the earlier `relativeTransform`
   restriction: Figma refuses size overrides on an instance nested in an
   instance. So this could only ever be fixed on the card main, which is also
   what the coordinator meant by not fighting it on the instance.
2. **Card height is driven by the Stats column, not the sparkline.** Body is
   HORIZONTAL and hugs vertically; Stats is 100 tall, the sparkline 64. Probed
   at 64, 100, 112 and 120 on a throwaway clone: body stayed 112 and the card
   stayed 231 every time. The card only grows if the sparkline passes 100.

So I cleared the stale override on all four card mains and let the sparkline
take its natural 64. Result: **all 32 placed cards still 231 tall**, no card
resized, nothing clipped, Stats and sparkline do not overlap horizontally, and
the vector stays inside Body on all 32.

Alignment is better than before, not worse: Body centres on the counter axis,
so the sparkline centre now sits at 50 against the Stats centre at 50 — exact.
At 44 it was centred too, but on a box with 4px of slack against a 40-tall
main, which is the sort of near-miss that drifts.

**Verdict for the coordinator: the card reads better and nothing needs the
40-tall alternative.** The steeper line is legible at a glance where the old
one was nearly flat, and it cost no height.

*My own error worth recording:* the first probe printed card, body and stats
heights after each resize but never read back the sparkline height, so it
looked like "resizing changes nothing about the card" when the truth was
"the resize never happened". I only caught it because the numbers were
suspiciously identical across four very different requested heights. Read back
the thing you changed, not only the things you expect it to affect.

### Jacob is awake — "It can't take up this much room" (1959539344, on the locks thread)

He is looking at the locks card I had just given a Status column to, and says
it will sit at half the screen width on a card. The table was 1,376 wide with
six columns; it had to fit roughly 720.

Compressed rather than redesigned:
- **Metal folded into the order cell** — "PO-2481 · Gold" replaces a separate
  140px Metal column.
- **Customer name dropped.** "PO-2481 · Dana Whitfield" becomes "PO-2481". On
  a card attached to an order, the customer is already on the screen; it was
  the widest thing in the row and the least load-bearing.
- **Columns rebalanced** to Order (fill, 150) · Status 70 · Locked spot 140 ·
  Locked 140 · Action 140, gap 16 -> 12. Card 1,376 -> 720.
- **The confirm warning moved to its own line.** At 114px the sentence "Unlock
  reprices this order at today's feed." wrapped to four lines inside the Order
  column and blew the row to 93 tall. The Confirming variant is now a
  two-part row: the five columns on one line, the warning spanning the full
  width beneath. Row 40 -> 68, card 288 -> 316 in that state only.

Nothing was lost but the customer name: status, both legs of the locked spot,
the timestamp, who locked it, and the actions all survive at half the width.

Three traps hit in one pass, all mine:
1. Changing the Confirming row's `layoutMode` to VERTICAL **collapsed its
   width to 254** — an auto-layout frame re-derives sizing when the axis
   changes, so the explicit width had to be re-set afterwards.
2. The same change left `layoutSizingVertical = FIXED` at the stale 734 from
   the collapsed state, so the row stayed 734 tall with 52 of content in it.
   Setting HUG fixed it. **A frame that looks absurdly tall after a layout
   change is usually holding a fixed height, not mis-measuring.**
3. First column pass left Order at 114 and "PO-2470 · Platinum" clipped —
   caught by the clipped-text detector, not by eye, because the cut happened
   mid-word ("Platinun") and reads as a real string at a glance.

After: 4 sections 0 overlaps / 0 out of bounds, parent 1648x11402, both lock
sets 0 overlapping variants, 0 clipped anywhere in the lock components.

Still open on this thread: whether the card is per-order (in which case the
order number is redundant too and rows become one per metal) or a cross-order
list as drawn. Asked rather than assumed.

## 2026-10-09 03:30 — Jacob awake, four comments

Poll filter updated per the coordinator: **a thread needs action whenever its
newest message is Jacob's, resolved or not.** Re-ran the whole file under the
new rule — 21 threads, 3 needing action, **0 of them resolved**, so nothing had
been missed by the old filter here. Worth having checked rather than assumed.

Pin hit-test first, per the standing rule. Comment 1959542182 is pinned on
1:556 at 668,1056; the hit chain lands on the **Adjustments** card (104:5466),
not the frame and not the Logs below it.

### Done this cycle — the spot card rebuilt (1959435183, 1959542182 in part)

"Put the ask back on the right (it's fine if the card gets a little bigger).
I think I like the percentage in parentheses. And yes, lets go back to the old
trendline, and that can live underneath the spots." Plus "show active
adjustments on the main card."

- **Bid left, Ask right**, each column stacking label / amount / change. Card
  332x231 -> 332x301 desktop, 358x231 -> 358x301 mobile.
- **One change treatment everywhere**: dollar first, percent in parentheses.
  The ask had been percent-first on all 32 placed cards; all rewritten.
- **Sparkline moved underneath** the two columns.
- **Active adjustment stated on the card**: a line reading
  "Adjustment  nFusion · −0.20% / +0.20%", per metal, taken from each metal's
  active source — Gold and Palladium carry figures, Silver and Platinum read a
  bare dash because their active source has no adjustment standing.
- The two dialog screens were FIXED height and clipped 12 texts each once the
  cards grew; both resized 1667 -> 1761 with their scrims stretched to match.

Three mistakes of mine in this one, all caught before Jacob could see them:

1. **Stats collapsed to 1px.** Switching it to HORIZONTAL left its vertical
   sizing FILL inside a hug parent, so it took zero height. The repair is the
   same every time now: after changing an auto-layout axis, re-assert HUG down
   the chain. That is the third time a layout-axis change has broken sizing
   this session — it is not an edge case, it is what changing the axis does.
2. **`setProperties({ Value: ... })` failed on all four Amount instances** —
   the real key is `Value#612:0`. Component property keys carry an id suffix;
   look the key up on the instance instead of typing the human-readable name.
3. **Stretching the sparkline to full width did nothing useful.** The frame
   went to 300 but the vector inside stayed 112 wide, anchored MIN/MIN, so the
   line sat stranded in the left third. Reverted to its natural 120. Making it
   span the card needs the vector's constraints changed, which is a library
   change, not something to fake here.

Still open from these four comments, in order:
- the old (shallower) trendline — library change, to hand over;
- get rid of the parent components frame (1959541173);
- park the Adjustments card and redo both logs, components first (1959542182).

### Done — parent components frame removed (1959439919)

"get rid of the parent components frame, I don't want them all living on the
same parent frame. They should be actually seperated please."

The four nested sections — Spots, Sources, Adjustments, Spot Locks — are now
top-level sections on the page, laid out in a row above the note at y=-5999,
and the empty `Components · Spots` wrapper is deleted. His words were explicit
("get rid of"), which is the standing bar for deleting rather than parking.

Verified: **1,220 instances before, 1,220 after** — reparenting a section does
not touch instance links. Page now holds 6 children with 0 overlaps:
the note, the Draft section, and the four component sections.

`Components · Rates` is untouched. It is a single section holding seven
component sets directly rather than a wrapper around nested sections, so his
complaint may not apply to it; asking rather than guessing.

### Sparkline revert — snapshot #2 taken, update not yet published

Coordinator: Jacob reverted Chart / Sparkline to 120x40 with the 20-climb
line, and the Series vector is now horizontal STRETCH / vertical SCALE, so
after his next publish the instance can be stretched to full width and the line
follows. Snapshot taken first, to
`scratchpad/spots/sparkline-snapshot-2.md`.

Probed the library: main is still **120x64 with the vector at 112x56 MIN/MIN**,
so the revert has not landed. Leaving the sparkline exactly as it is, per the
instruction not to fight it on the instance.

One thing the snapshot makes predictable that was not true last time: the cards
**will** shrink when this lands. Stats is now 64 tall, not 100, because Bid and
Ask sit side by side rather than stacked — so the sparkline at 64 is currently
tied with Stats for the tallest thing in Body. Dropping it to 40 should take
the card from 301 to about 277. Last time I argued the card could not change
height because Stats dominated at 100; that reasoning expired the moment I
rebuilt the card, and it would have been easy to repeat it out of habit.

### 03:48 — Jacob: "I can't see anything because it's all overlapped" (1959551453)

Pinned on Feed Notice (9:1935). **My fault, and a repeat.** Rebuilding the spot
card took it 231 -> 301, which took the component set 502 -> 642, and I never
re-flowed the Spots section afterwards. Spot Metal Card, Spot Metal Card /
Mobile and Feed Notice all stacked on each other.

I have re-flowed sections after a resize maybe six times tonight and forgotten
twice, and both times Jacob saw it before a detector did — because I only ran
the section detectors when I happened to think of it. **The re-flow is now part
of the same step as the resize, not a thing to remember afterwards.**

Fixed: Spots 994 -> 1736 tall, 0 overlaps, 0 outside, and the four sections
re-laid on the page with 0 page-level overlaps.

Also found by rendering it: the **Down variant default was incoherent** —
titled "Gold", carrying Platinum's prices ($978.30 / $981.10), with Gold's
change figures ($18.40 / $18.60) beside them, and a "Stale" footer on a card
whose siblings say Live. Now a consistent Platinum: $12.10 (1.24%) and
$12.30 (1.25%), active source Kitco with no adjustment standing, Live footer.
That incoherence predates tonight but only became visible once Bid and Ask sat
side by side where you can read them against each other.

### Still queued, all three from Jacob in the last few minutes
- 1959552013, pinned on the Adjustments card: "Instead of this terrible horrid
  thing, make a single adjustment card. REmove this though."
- 1957615129, pinned on Spot Locks: "The entire component is still a horrid
  mess. Idk why you're trying to make it a table. Make a lock card that
  contains a single lock, then we can go from there."
- 1959542182: both logs to be redone, components first.

Common thread in all three: he wants **one card per thing**, not a table of
things. That is the same instruction three times, and I should read it as a
principle for this file rather than three separate fixes.

## 2026-10-09 05:00 — the brief was overtaken; Jacob rewrote the file himself

Picked the file back up with three queued directions (single adjustment card,
single lock card, both logs components-first). **All three are now behind six
newer ones**, and two of them Jacob has already carried out himself. Polling
first and reading the whole thread list before starting is the only reason I
did not spend an hour building a card he had already deleted the context for.

What he did while nobody was driving:

- **The Rates page is empty.** 1959553211: "We're gonna start over here.
  Remove everything, start with a single screen and a rates card. We're only
  going to do rates by weight volume." He removed everything. The page has
  zero children. Nothing of mine to park or delete there.
- **The Spots draft section holds one screen.** 1959551453: "Remove all the
  screens but the base screen … We can keep the components, but I only want to
  see one base screen until we're headed towards finalization." Sixteen screens
  are gone; `1:556` survives, and he rebuilt it: the Sources, Adjustments and
  Locks cards are off it, and the active-adjustment line that was on each spot
  card is now a banner above the grid, which is what 1959552645 asked for.
- **He drew the spot card he wants.** `31:8287`, pulled out of the mobile set
  as a loose COMPONENT, with 1959570811 pinned on it: "This is how the spot
  card should look." and "For desktop and mobile."

So the queue he is working to now, newest last: single adjustment card ·
single lock card · both logs redone with **two rows per entry** (1959574755,
"all the important information is essentially unreadable … try having two rows
per log", "similar to mobile") · Rates restarted as one screen and one rates
card by weight band · Sources desktop to catch up with mobile (1959573976,
"mobile version is solid, looks much closer than the desktop version") ·
and over all of it 1959584311: **"Lets focus in on one thing at a time. We'll
start with spot cards."**

### Done — the spot card, to his drawing, desktop and mobile

Took `31:8287` as the specification and read its structure rather than its
picture. The differences from what was there were not cosmetic:

- padding moves to the **root** (12) with a gap of 8, instead of three
  different paddings on title, body and footer;
- the two figures sit in one SPACE_BETWEEN row with the right-hand column
  right-aligned — that is "spots not justified between" from 1959552645;
- the amounts are the Amount component's **Stat-sm** variant (30px), not Body
  (15px);
- the sparkline **fills the card width** at 30 tall;
- hairlines are strokes on the title row and the footer, so the old `Hairline`
  rectangle between body and footer is redundant;
- the footer reads "Updated 14s ago".

Applied to all four variants: desktop Up `31:7600`, desktop Down `31:7646`,
mobile Up `31:8241`, and his own card folded back into the mobile set as
`Direction=Down`. Every card 215 tall — his number — against 271 before, and
the four on the screen followed without losing a text override. Screen
1440x659 -> 1440x603.

**I kept Ask on the left and Bid on the right, which is what he drew and the
opposite of what he typed three hours earlier** ("Put the ask back on the
right"). Flagged on the thread as the one thing to tell me about, because it
is a one-line swap and a silent correction of his own drawing is worse than
asking. Rule for later: when his words and his *drawing* disagree, the drawing
is newer and wins, but say so.

Four traps, three of them already in this log and hit anyway:

1. `setBoundVariable('strokes', v)` throws — paints bind through
   `figma.variables.setBoundVariableForPaint(paint, 'color', v)` and then you
   assign the returned paint. Cost one aborted run, which left the root
   padding written and nothing else; the script was idempotent so the re-run
   was clean. **Write these transforms so re-running them is safe**, because a
   mid-script throw is normal.
2. The empty-wrapper sweep ran *before* the node that emptied the wrapper
   moved, so `Frame 1` survived as an empty frame and his card came out 302
   tall instead of 215. Order the cleanup after the moves, not with them.
3. Footer came out 48 tall against his 26: the Spacer between the text and the
   button was holding a stale 40 height. An auto-layout spacer wants
   FILL on both axes, not HUG — an empty HUG frame keeps whatever it last had.
4. The desktop Down variant kept the **Up** sparkline after the swap, because
   I matched the variant by the card's direction and only the Up main was
   looked up. Caught by rendering the set, not by the property dump.

### The Down sparkline is broken in the library, not here

The detector reported "Series in Sparkline" outside its frame on both Down
cards. Measured before believing it: the library main is 120x40 and its Series
vector sits at y=26 with height 20, so **the vector ends 6px below the
component's own bottom edge**. The Up variant is correct at y=6. At the 30
height the cards use it scales to 4.5px of overhang, which reads as the line
escaping the card.

Not fixable from a consuming file — a nested instance's vector cannot be moved
— so it is pinned on the component: comment 1959594084 on `884:2`. The cards
keep 30 meanwhile, which is what Jacob drew.

Worth recording that the *good* news arrived the same way: the sparkline
revert the coordinator warned about **has landed**. The main is 120x40 with the
vector STRETCH horizontally, which is why the line now spans the whole card.
The predicted card shrink happened too, just not for the predicted reason —
the card went 301 -> 215 because Jacob redesigned it, not because the
sparkline lost 24px.

### Token sweep — Spots page, before and after

Scope: the one remaining screen and every local component in the four
component sections, skipping instance internals because those follow their
main.

| | before | after |
|---|---|---|
| gaps bound | 35/178 (20%) | **131/144 (91%)** |
| paddings bound | 24/211 (11%) | **130/211 (62%)** |
| fills | 210/210 (100%) | 210/210 (100%) |
| strokes | 24/24 (100%) | 24/24 (100%) |
| stroke weights | 16/16 (100%) | 16/16 (100%) |
| radii bound | 22/29 (76%) | 22/29 (76%) |

210 bindings written, 0 errors, and no node changed size — screen, all four
card variants and the metals row measured identical before and after.

The gap denominator falls from 178 to 144 because 26 frames have a gap of
**zero**; a zero gap is not a hardcoded number and there is no token for it,
so the after-count reports them separately rather than as failures. On the
before-count's own definition the gap figure is 23% -> 91%.

**101 values are still hardcoded, every one of them because the Scale
collection has no step holding it**: spacing 10 (55 uses), 14 (12), 6 (12 as a
gap, 6 as a padding), 20 (8), 52 (1), and radius 5 (7). Requested on the
library, pinned on Foundations: comment 1959595502.

I did **not** round them to the nearest existing token, which the standing
rule offers as the stopgap. That stopgap is for a value I need while building
something new; applying it here would move spacing on screens Jacob is
reviewing this minute, to no benefit, and he has just said one thing at a
time. Most of the 10s are inside the Adjustments and Locks components he is
about to have rebuilt, so they will likely vanish without anyone touching
them. Recorded as a deliberate deferral, not an oversight.

### State after this pass

- Spots page: 5 top-level children, 0 collisions. Draft section resized
  8200x6354 -> 1640x803 around its one screen; the four component sections
  re-flowed and re-laid in a row, 0 members outside, 0 sibling overlaps.
- 1 screen and 4 card variants: 0 clipped text, 0 nodes past a frame edge
  except the library sparkline overhang above.
- Rates page: empty, by Jacob's hand.
- `31:8287` no longer exists as a loose component; it is `Direction=Down`
  inside `31:8240`.

Deleted this pass, recorded as required: the `Hairline` rectangle in each of
the three variants that had one (replaced by a stroke on the footer), and the
empty `Frame 1` wrapper left inside his card after its contents moved. No
component, variant, screen or instance was deleted.

## 2026-10-09 05:20 — Jacob stayed on spot cards, and asked for options

1959597009, on the spot card thread: "AMount needs another size that's a
little smaller than the one we're using for the spot cards atm. Lets also make
a variant with the spots stacked. Actually, go ahead and make a couple of
different variants that you think might look good."

So the file does **not** move on to the adjustment card yet. Good that the
poll ran before the next job started.

### The Amount ladder has a hole in it

Read the set rather than guessing what "a little smaller" meant: Micro 12,
Small 13, Body 15, **Stat-sm 30**, Stat 36, Display 64. The cards use Stat-sm.
15 to 30 is the only doubling in the ladder, so there is nothing between a
body line and a headline — which is exactly the step he is asking for.
Requested at 22 to 24 SemiBold, pinned on the component: 1959598310 on
`612:12`. Every option below is drawn at 30 and moves onto the new step when
it lands.

### Three options, built beside

- **Stacked** `197:1331`, 332x222 — the one he asked for. Both spots full
  width, label left, figure and change trailing right, baseline-aligned.
- **Lead** `197:1374`, 332x253 — one headline figure (bid at Stat 36) with its
  change under it, the ask as a quiet second line. The only one that states
  which number matters.
- **Compact** `197:1418`, 332x162 — no trendline, Body-size figures. Four of
  them stop dominating the screen, but it drops the chart he asked to have
  back, so it is there as a reference point rather than a recommendation.

First Stacked attempt was too tight: two 30px figures 8px apart read as one
block. Loosened the row gap to 12 and the figure-to-change gap to 12.

### Hug and fill sweep — and the two mistakes it made first

New standing rule from Jacob: children HUG or FILL with tokenized or
SPACE_BETWEEN gaps; FIXED only on the screen, a viewport region whose height
is the design, and sizes that are a token.

**Spots page before: 145 children with FIXED sizing inside an auto-layout
parent (75 horizontal, 88 vertical).**

Split the sweep deliberately. The components Jacob has queued for rebuild or
removal — the Adjustments card and rows, the Spot Locks table and lock rows,
and the four log components — hold **105** of the 145, and converting them is
work thrown away the moment their replacements are built hug-and-fill from the
first line. Left alone on purpose, counted and named.

The survivors went **34 -> 35**, which needs explaining, because two reverts
inside it were me catching my own damage:

1. **I converted things the rule exempts.** The site Header band went to HUG
   and the screen lost 48px; switches (36x20) and the dialog's 28x28 close
   button went to FILL and stretched. A Switch is a control, not a container.
   Put back as FIXED at their control size — that is the rule's own
   "sizes bound to a size token" clause, and reading the rule twice would have
   been cheaper than reading the render.
2. **Button does not hug.** Setting the feed-notice and dialog buttons to HUG
   took SM from 32 to 18 and Default from 40 to 20, because the library's
   Button carries its height as a fixed value with no vertical padding, so
   hugging gives the bare label. The banner went 56 -> 44 before I caught it.
   Reverted to each main's own height, and reported to the library rather than
   papering over it locally: 1959602671 on `14:4`. This will hit every file
   doing this sweep.

What the sweep actually fixed and kept: the Sources table columns
(Status 150, Last tick 170, Metals 380, all hand-set) are FILL now, which is
the case the rule names first; the card Bodies are HUG.

The 35 that remain in the survivors are all legitimate: 1 Header band,
7 Sparklines, 2 Hairlines, 4 Switches, 4 Close buttons, 8 dialog buttons,
2 notice buttons, 7 icons.

**The sparkline height is the one I am not sure about.** It is FIXED at 30
because that is what Jacob drew, and there is no size token to bind it to —
the Scale collection holds spacing, radius, stroke and opacity only. Recorded
as a deliberate exception rather than quietly rounded.

### The latent bug the sweep exposed

Switching the card Body from FIXED to HUG dropped the **Up** variants to 203
while the Down variants stayed 215. The cause was not the sweep: Body on the
Up variants carried `primaryAxisAlignItems = SPACE_BETWEEN`, which packs
children and ignores itemSpacing when the frame hugs. The fixed 117 height had
been hiding it, so the 12px gap under the figures was slack in a fixed box
rather than the token gap it looked like. Set to MIN on all seven cards; all
four shipped variants are 215 again.

**That is the general shape of this rule's value: a fixed height does not just
freeze a size, it hides whether the layout underneath it works.**

State: screen 1440x603 unchanged, Metals row 215, Feed Notice 56, dialog
variants back to 892/884/520/512, 0 clipped text, 3 overflow hits and all
three are the known library Down-sparkline overhang.

---

# Pricing file worker log (FdBKQiTCRJNS3uJeD1n5zd) — started 2026-10-09 ~22:00 local

## Environment note
The `figma-use` skill is not installed in this harness and the
`skill://figma/figma-use/SKILL.md` MCP resource is not reachable (no
resource-reading tool is exposed). Worked to the worker-protocol rules
instead. Flagged for main.

## Poll 1 — three new comments from Jacob overnight, all hit-tested

Baseline tripwire: Spots page 5 children / 744 nodes; Rates 0 / 0.

What Jacob did himself after 05:00Z: deleted the `Spot Metal Card/Up`
variant (`31:7600`), the whole mobile set (`31:8240`) and all three options
offered to him (`197:1331` Stacked, `197:1374` Lead, `197:1418` Compact).
All five resolve through `getNodeByIdAsync` with `removed:false` and
`parent:null` — Figma's deleted-main-still-backing-live-instances state.
**He picked none of the three options; he kept his own card.** The three
options question is therefore closed, not outstanding.

He also drew a new page wireframe on the screen (raw rectangles, no auto
layout): `202:2262` Frame 1 = LOCK LEDGER panel 1023 wide + DEFAULT GLOBAL
SELECTION panel 329 wide; `202:2272` Frame 3 = "???" panel 680 + ADJUSTMENT
LEDGER panel 680. Screen grew 1440x603 -> 1440x1782.

### 1960977153 "replace main screen cards with this one please" — DONE
Pin on `31:7599` @152,125, inside the only surviving variant. Gold, Silver
and Palladium were still instances of the deleted Up main, which was a
half-finished leftover: its title row carried a stray Button instance
labelled "Button" plus an arrow-left icon and a redundant Frame 6 / Frame 5
wrapper pair. Swapped all three onto `31:7646` with `swapComponent` (no
`remove()` anywhere), then restored each metal's name, ask/bid amount and
change through the bound `Value#612:0` property, and its direction flair
through the badge's `Label#64:99` + Intent and the sparkline's Direction.

**The tripwire fired and was right to.** Spots went 744 -> 726. The
decrease is exactly explained: an Up card is 35 nodes, the clean Down card
is 29, 3 x 6 = 18. The abort rolled back cleanly (verified: still 744, cards
untouched). Re-ran with the blanket no-decrease rule replaced by an
exact-delta assertion (`Spots: -18`, `Rates: 0`) plus a structural guard on
COMPONENT / COMPONENT_SET / SECTION counts, which held at 10 / 3 / 5.
Recommend that shape generally: a bare "never shrink" rule cannot pass a
legitimate swap onto a simpler component, an exact predicted delta can.

**Fault the swap exposed:** the change figures on the three Up cards came
through red, because the colour is bound on the component and the component
is the Down card. Colour is what carries the sign here — which also settles
the open question about Platinum reading "$12.30 (1.25%)" with no minus: the
convention is sign-by-colour, so no minus is wanted. Bound the six change
texts (ask + bid on three cards) to `text/success`, the exact sibling of the
`text/danger` they carried. Verified by render: three green, one red.

Result: Metals row 1376x215, four instances of `31:7646`, all 332x215, all
FILL/HUG. Open question put to Jacob in the reply: the set holds only
Direction=Down, so the up flair on three cards is a local override — offered
to add Direction=Up back as a proper second variant.

### 1960975344 "Ghost button to see lock ledger page" — recorded, not built
Pin resolves to screen(905,638) -> content(905,574) -> Frame 1 local
(873,35), which lands inside `202:2283` Rectangle 5 (807..1004, 26..65) —
his own placeholder block in the LOCK LEDGER panel header. Confirmed to him.

### 1960975364 "Ghost button to edit sources" — recorded, not built
Pin resolves to Frame 1 local (1280,31), inside `202:2260` Rectangle 2, the
DEFAULT GLOBAL SELECTION panel. Confirmed to him.

Both are annotations on a wireframe whose panels are still bare rectangles,
and his own ruling 1959584311 is one thing at a time, so they are recorded
as the spec for the lock card (his item 3) and the Sources rebuild (his item
6) rather than dropped as finished buttons onto a sketch. Asked him on each
thread whether he wants them on the wireframe today.

Library note: Button has no "Ghost" variant — Variant is
Primary / Secondary / Tertiary, and Tertiary is the ghost. No library block.

Snapshot on disk: `scratchpad/spots3/metals-snapshot-2026-10-10.json`.
Renders: `scratchpad/spots3/metals-after.png` (red-change fault),
`metals-final.png` (corrected).

---

## Polls 2-3 quiet — built three of the four blocks on Jacob's wireframe

Main routed: the wireframe IS the answer to "what next", build onto it one
panel at a time. Announced each start on his thread.

### The missing spacing tokens have LANDED
The library answered 1959595502 since the last sweep. `spacing/2xs+`=6,
`spacing/xs+`=10, `spacing/sm+`=14, `spacing/md+`=20 now exist, alongside
`radius/md`=6. **That retires the whole "101 hardcoded values, no token
holds them" deferral** — everything I built is bound, and the Spots page
sweep that was deliberately deferred can now finish. Only radius 5 still has
no home (radius/sm=4, radius/md=6, radius/base=8). No local override was
needed anywhere, so the override permission main granted went unused.

### Components built, all components-first
- `212:792` **Log Row**, 648x64 — ONE generic two-row entry used by every
  ledger, not one per log. Line 1 is Primary + Trailing distributed by
  `SPACE_BETWEEN`; Meta is a single FILL line under it. Cloned from the
  mobile Lock Log Row Jacob called solid, then the Spacer frame the hug/fill
  rule forbids was dropped and the row given its own tokenized vertical
  padding, so it owns its 64 height instead of inheriting it from the
  spacer's size. Named generically after the first build, once it was clear
  the lock ledger wanted the identical shape.
- `213:792` **Adjustment Ledger**, 680x254 → instance `214:809`.
- `215:835` **Lock Ledger**, 1023x595, eight entries → instance `216:881`.
- `217:944` **Default Global Selection**, 329x262 → instance `217:976`.

### The two ghost buttons he pinned
Built both. The library has no Ghost variant — Variant is
Primary/Secondary/Tertiary and Tertiary IS the ghost, so no library block.
Both carried a **leading arrow pointing left** by default, which on a "go to
the page" button points back the way you came; hidden through the
`Show leading icon#25:61` property, never through `.visible`.

### Faults the renders caught that the API did not
1. The four screen cards' change figures came through red after the swap
   (fixed earlier, see above).
2. **The adjustment ledger contradicted the notice banner.** The banner on
   the same screen reads "Adjustments active · Gold, Palladium ... Gold back
   0.20% and Palladium back 0.25% on nFusion, set by Dana." My first draft
   had Gold and Silver active. Rewrote the three entries FROM the banner
   text read back out of the file rather than from memory, so the badge
   "2 active", the banner and the rows now name the same two metals in the
   same vocabulary. This is the numeric-claim-vs-rows detector earning its
   place on a screen nobody had cross-read.

### Verification on all seven new nodes
0 unbound gaps, 0 unbound paddings, 0 clipped text, 0 overflow. The only
FIXED children are the two Buttons, which is the known library main that
will not hug (1959602671) and is a legitimate control-size exemption.

### Deliberately NOT done
- **Jacob's grey sketch rectangles are still in place under every card.**
  Main asked for them to be replaced; the no-delete-without-Jacob's-word
  rule is Jacob's and an orchestrator cannot lift it, so each real card sits
  on top of his block at the same position and the sketch survives
  underneath. The strip of grey showing below each card is an honest review
  signal: it shows exactly how much shorter the real card hugs than the
  block he drew. Asked him when to clear them.
- **Queue item 2, collapsing the 4-variant Adjustment dialog `25:2901` into
  a single card, is NOT done and is not on his wireframe** — the wireframe's
  ADJUSTMENT LEDGER block is the log, which is item 4. The dialog is a modal
  and has no block. Flagged to main.
- The old `113:4314` Lock Log Row is superseded by Log Row but left in place.

### Open with Jacob
1. Direction=Up as a real second variant on the spot card (up flair is a
   local override on three cards today).
2. When to clear the grey sketch blocks.
3. What goes in the "???" block — pinned as 1960981683.
4. Whether he wants "Default global selection" as the card title; it
   crowded the button at 329 wide so it reads "Default source".

## Queue correction, token sweep closed, and Rates rebuilt

### Item 2 was mis-stated in the handover, and item 6 is dead
Read Jacob's originals rather than the predecessor's summary of them.
1959552013 "Instead of this terrible horrid thing, make a single adjustment
card. REmove this though" is pinned on **`119:4547`, the grouped Adjustments
CARD** — not on the dialog `25:2901`. Fifteen minutes before it, 1959542182
said "We don't need this card. We just need to show active adjustments on
the main card." He resolved both at 02:37Z, immediately before drawing the
wireframe, and the wireframe has no adjustments card: active adjustments are
the notice banner, history is the ADJUSTMENT LEDGER. So item 2 is satisfied
by things that already exist, and the dialog was never its subject. Left
`25:2901` alone.

**Jacob deleted far more than anyone recorded.** Verified MISSING from the
file: `119:4547` Adjustments card, `104:5286` + `113:4417` the two Adjustment
logs, `104:5376` + `113:4496` the two Lock logs, `32:7521` Locks card,
`31:8653` Lock Row, `17:1965` the DESKTOP Sources card. That last one kills
item 6 as written — there is no desktop Sources card left to bring up to
mobile's standard, and the 329-wide Default source panel in his wireframe is
mobile-shaped, which is the same answer by another route.

### Token sweep on Spots — finished, deferral closed
22 unbound gaps and paddings remained (gap 6x2, 8x2, 16, 24; pad 10x7, 14,
20x8). Every one had a token after the library landed the `+` steps. 22
bindings written, **0 skipped, 0 nodes changed, 0 sizes moved** — screen,
metals row, card, all three new cards, Feed Notice and Sources card measured
identical before and after. Gaps and paddings on the Spots page are now
100% bound. The predecessor's "101 values with nowhere to go" is closed.

### Rates rebuilt from nothing (1959553211, his only unresolved instruction)
Page had 0 children. Built two sections, `Rates` holding the component and
`Draft · for review` holding the screen.
- `223:988` **Rate Card**, 1376x319 — title, badge "4 bands", four weight
  bands as the same two-line row. Band and rate on the top line, what it
  pays underneath.
- `223:1028` **Admin / Pricing — Rates, by weight band**, 1440x627 — site
  header and Admin Header cloned from the Spots screen so the chrome is
  identical, Rates chip flipped to Selected=True, Spots to False, breadcrumb
  tail set to Rates.

Two things worth recording:
- The row component now serves ledgers, sources and rates, so it is renamed
  **`212:792` Entry Row** (was Log Row, was Adjustment Log Row). Instances
  follow a rename, so nothing broke. It still sits in the Adjustments
  section, which is the wrong home for a component four surfaces use; noted,
  not moved, because moving sections is churn Jacob did not ask for.
- First draft repeated "at today's bid of $2,411.20" on all four rows. The
  basis belongs on the screen once, so it moved into the Admin Header
  description and the rows now read "Pays $2,049.52 per ozt". Arithmetic
  checked against the gold bid the Spots page states: 85/88/90/92% of
  2,411.20 = 2,049.52 / 2,121.86 / 2,170.08 / 2,218.30.

Rates page verification: 0 unbound gaps, 0 unbound paddings, 0 FIXED
children, 0 clipped text, 0 overflow.

Asked him whether he wants Silver, Platinum and Palladium as three more
cards; only Gold is drawn, because he said "a rates card".

## Quiet-cycle detectors, and two defects they found

Ran section containment, section overlap, variant overlap, clipped text and
numeric-claim-vs-rows across both pages.

- **Section containment: 1 hit.** The new Default Global Selection component
  sat at y=1100 in a Sources section only 818 tall, so it hung outside its
  own section. Moved to y=820 and the section grown to 1130. All sections on
  both pages now contain every member; 0 section overlaps, 0 variant
  overlaps, 0 clipped text.
- **Numeric claims: 7, all true.** "2 active" on the adjustment ledger (3
  rows, 2 active + 1 expired), "2 active" on the lock ledger (8 rows, 2
  expiring, 4 released, 2 expired), "3 sources" (3 rows), "4 bands" (4
  rows). Checked, not assumed.

### Two defects on the Spots screen, both standing-rule fixes
1. **Content was FIXED at 1718 holding 136px of nothing.** Its children add
   to 1582. Set to HUG; the screen went 1782 -> 1646 and the dead band at
   the bottom is gone. This is the rule's own point — a fixed height hides
   whether the layout under it works.
2. **Jacob's bottom wireframe row was 8px wider than the top row.** He drew
   two 680 blocks with a 24 gutter = 1384, against a 1376 content column, so
   the page edge was ragged and Frame 3 overflowed. Moved the second block
   from x=704 to 696, giving 680 + 16 + 680 = 1376. Both rows now start and
   end on exactly the same pixel. Verified by absolute bounding box, not by
   eye.

Node counts unchanged by both (Spots 964). To mention at the next natural
reply rather than as its own comment.

## State at hand-off

- **Spots** `1:556`, 1440x1646. Four spot cards from one component; lock
  ledger, default source and adjustment ledger all real; "???" still his
  grey block; his sketch rectangles still underneath every card, undeleted.
- **Rates** `223:1028`, 1440x627. One screen, one rate card, weight bands
  only, built from an empty page.
- Components: `212:792` Entry Row, `213:792` Adjustment Ledger, `215:835`
  Lock Ledger, `217:944` Default Global Selection, `223:988` Rate Card.
- Both pages: 0 unbound gaps, 0 unbound paddings, 0 clipped text, 0
  overflow, 0 section problems. Only FIXED children are the screen frames,
  Jacob's own sketch frames and the library Buttons that will not hug.
- Every instruction Jacob has given is done. Five questions are open with
  him and none blocks anything.

---

## 1960987482 — "not reflecting edit button that's supposed to be there?"

Checked rather than guessed. The button was never missing: the component
`31:7646` carries `Label#25:0 = "Edit"` on its footer button, and all four
screen instances carried a stale text override `"Adjust"` that beat it.

**Root cause is the same one that produced the red change figures earlier:
`swapComponent` preserves overrides by layer path, so every override the
three cards had accumulated against the DELETED Up main came across onto
the new card and kept winning over the new main's own values.** Two
symptoms from one cause, and the second only surfaced because Jacob looked.
The lesson for any swap: a swap is not a clean slate, and the overrides it
carries are invisible in the API unless you diff instance against main.

Fix: `resetOverrides()` on all four, then re-apply ONLY the real data —
metal name, the four figures through `Value#612:0`, badge label and Intent,
sparkline Direction, and `text/success` on the up cards' change figures.
The footer label now inherits "Edit" from the component on all four, and
anything else stale went with it. Row still 1376x215, node counts unchanged.

Standing check to run after any future swap: for each instance, compare
every component property against the main's default and treat any
difference that is not deliberate data as a stale override.

## 1960987839 / 1960987874 — two cards in the sources column

Pin hit-tested to `Spot Sources/Body/Row/Kitco/Line 1` — he is pointing at a
source row's top line, which is exactly what he then describes.

His words: "We need two cards here. One is for toggling on/off spot history
storage from the the sources, so this one works. We don't need metal thing
here though. Show on/off badge, toggle, last update" and, as a reply, "The
next thing we'll need is which source to use for our global default".

**He is editing the file live while I work.** Mid-pass, Rectangle 1,
Rectangle 2 and the DEFAULT GLOBAL SELECTION label disappeared from Frame 1
— he cleared his own sketch blocks there. So re-read before assuming the
canvas is as you left it, and never cache structure across a pass.

### Card 1 — Spot history (`30:3429`, instance `235:1175`)
Kept the card shape he approved. Row `30:3404`, renamed **Spot Source Row**
(dropped "/ Mobile" — there is no desktop twin any more): Line 1 is now
name on the left and a Trailing group of on/off badge + toggle on the
right, distributed by SPACE_BETWEEN with the Spacer frame gone, and the row
given its own tokenized vertical padding since the spacer had been
supplying the height. Meta is "Last update 14s ago" — the metals clause is
gone, as asked. Facts preserved from the old card: nFusion on/14s,
Kitco on/9s, LBMA off/no tick. Title "Spot history", badge "2 on", which
matches the rows.

### Card 2 — Global default (`217:944`, instance `217:976`)
Repurposed the Default Global Selection card rather than leaving an orphan.
A single-choice picker built from the library **Chip** (the same control as
the Rates/Spots chips in the Admin Header), because Jacob's rule bars radio
icons and no Select component exists in this file. nFusion selected, Kitco
available, LBMA absent because it is switched off — the same fact card 1
states, so the two cards cannot contradict each other.

Two corrections after rendering: the chips arrived carrying a dismiss "x",
wrong for a single-choice default, turned off via `Show dismiss`; and the
Edit sources ghost button was on the wrong card, since his original pin was
at the TOP of this column, which is now Spot history, and that is the card
that lists sources. Moved, and told him it is a one-line change back.

### Tripwire fired twice more, correctly both times
Once on the combined change (996 -> 982) and the deltas were two unrelated
causes mixed together. Split them and accounted for each: turning the
dismiss off cost exactly 16 nodes, and I asserted **page delta == the sum
of the chips' own node delta**, which is stronger than a guessed constant —
it proves the loss happened inside the nodes I touched and nowhere else.
The ghost move was +2, its own size, as expected. Component, set and
section counts unchanged throughout.

## Polling mechanism, and a quiet-cycle probe

Main asked for a foreground poll loop. **Not possible in this harness** — a
foreground `sleep` is refused outright, with the refusal explicitly barring
chained shorter sleeps as a workaround. The working equivalent, and the one
the worker protocol itself prescribes, is a background timer task whose
COMPLETION NOTIFICATION re-invokes the agent; re-armed each cycle it behaves
exactly like the loop. Verified across cycles 1-10. The detached `Monitor`
watch was stopped so a single poller owns the watermark — two watchers with
separate watermark files will swallow each other's events.

### Consistency probe (quiet cycle) — 19 checks, 0 faults
Three pairings that can silently disagree, all clean:
- every source row's on/off badge against its own toggle;
- every spot card's direction badge against its sparkline variant;
- every spot card's change figures against the colour token their direction
  demands (`text/success` for Up, `text/danger` for Down), both legs.

That third one is the regression test for today's two override bugs, so it
is worth keeping. Two scripting notes for whoever reuses this: `Trailing` is
a TEXT node in Entry Row and a FRAME in Spot Source Row, so every child
lookup needs a `'children' in n` guard; and variable names only resolve
through an async `getVariableByIdAsync`, so colour checks cannot live inside
the synchronous tree walk.

## Polls 8-12 — Jacob quiet since 04:00Z; screen tightened as his sketch cleared

He has now deleted Rectangles 1, 2 and 4 himself. What remains of his sketch
is `Rectangle 5` and the LOCK LEDGER label inside Frame 1, both sitting
underneath the real card and invisible, plus `Rectangle 3` and the
ADJUSTMENT LEDGER label inside Frame 2, and the "???" label.

With his blocks gone, Frame 1 was a FIXED 662 holding 595 of content.
Resized to 595; nothing overflows, node count unchanged. The screen is now
**1440x1579**, down from 1782 at the start of the session, entirely by
removing dead space rather than by dropping anything.

**Not tightened, and the reason matters:** Frame 2 is 680x333 while the
adjustment ledger in it is 254, but `Rectangle 3` is still 333 tall, so
shrinking the frame would push his own rectangle outside it. The dead band
there is held open by a node that is Jacob's to delete, not mine. Left
alone deliberately.

Also left: Frame 1 and Frame 4 are `layoutMode: NONE` with absolutely
positioned children, which the hug/fill rule would rather see as auto-layout
columns. Converting them means his leftover labels and rectangles become
layout children and would suddenly appear in the flow, so that conversion
has to wait until he has cleared them. Recorded as the follow-up, not done.

Bottom-left of the screen is now empty where the "???" block was. That is
his open question (pinned 1960981683), not a defect.

---

## Polling mechanism, and a quiet-cycle probe

Main asked for a foreground poll loop. **Not possible in this harness** — a
foreground `sleep` is refused outright, with the refusal explicitly barring
chained shorter sleeps as a workaround. The working equivalent, and the one
the worker protocol itself prescribes, is a background timer task whose
COMPLETION NOTIFICATION re-invokes the agent; re-armed each cycle it behaves
exactly like the loop. Verified across cycles 1-10. The detached `Monitor`
watch was stopped so a single poller owns the watermark — two watchers with
separate watermark files will swallow each other's events.

### Consistency probe (quiet cycle) — 19 checks, 0 faults
Three pairings that can silently disagree, all clean:
- every source row's on/off badge against its own toggle;
- every spot card's direction badge against its sparkline variant;
- every spot card's change figures against the colour token their direction
  demands (`text/success` for Up, `text/danger` for Down), both legs.

That third one is the regression test for today's two override bugs, so it
is worth keeping. Two scripting notes for whoever reuses this: `Trailing` is
a TEXT node in Entry Row and a FRAME in Spot Source Row, so every child
lookup needs a `'children' in n` guard; and variable names only resolve
through an async `getVariableByIdAsync`, so colour checks cannot live inside
the synchronous tree walk.

## Polls 8-12 — Jacob quiet since 04:00Z; screen tightened as his sketch cleared

He has now deleted Rectangles 1, 2 and 4 himself. What remains of his sketch
is `Rectangle 5` and the LOCK LEDGER label inside Frame 1, both sitting
underneath the real card and invisible, plus `Rectangle 3` and the
ADJUSTMENT LEDGER label inside Frame 2, and the "???" label.

With his blocks gone, Frame 1 was a FIXED 662 holding 595 of content.
Resized to 595; nothing overflows, node count unchanged. The screen is now
**1440x1579**, down from 1782 at the start of the session, entirely by
removing dead space rather than by dropping anything.

**Not tightened, and the reason matters:** Frame 2 is 680x333 while the
adjustment ledger in it is 254, but `Rectangle 3` is still 333 tall, so
shrinking the frame would push his own rectangle outside it. The dead band
there is held open by a node that is Jacob's to delete, not mine. Left
alone deliberately.

Also left: Frame 1 and Frame 4 are `layoutMode: NONE` with absolutely
positioned children, which the hug/fill rule would rather see as auto-layout
columns. Converting them means his leftover labels and rectangles become
layout children and would suddenly appear in the flow, so that conversion
has to wait until he has cleared them. Recorded as the follow-up, not done.

Bottom-left of the screen is now empty where the "???" block was. That is
his open question (pinned 1960981683), not a defect.

## Polls 13-14 — canvas hygiene while he is away

Every section on both pages was far larger than its contents, worst being
Adjustments at 1472x5511 around 3122 of content. Tightened all six to their
content plus a 48 margin:

| section | before | after |
|---|---|---|
| Spots / Draft | 1640x2296 | 1588x1727 |
| Sources | 1440x1130 | 454x1012 |
| Adjustments | 1472x5511 | 1094x3122 |
| Spot Locks | 1552x3095 | 1119x3095 |
| Rates / Rates | 1472x700 | 1472x487 |
| Rates / Draft | 1640x800 | 1588x775 |

**Tightening alone made the canvas worse, so it needed a second step.** The
widths shrank too, which left the four component sections sitting at their
old x positions with gaps of up to 1,186px between them. Re-flowed them into
an even row on a common top with a 200 gutter, and closed the same kind of
vertical gap on Rates. Result: 0 section overlaps, 0 members outside a
section, node counts identical on both pages.

Worth remembering: resizing sections to fit is only half the job — the
positions have to be re-flowed in the same pass, which is the same trap a
predecessor hit when a component grew and its section was never re-laid.

Process note: armed one poll cycle with a detached `&` by mistake, which
does NOT wake the agent. Only `run_in_background: true` produces the
completion notification. Re-armed correctly.

## Consolidated verification — authoritative state, polls 14-15

Read-only sweep of both pages in full.

| | Spots | Rates |
|---|---|---|
| nodes | 983 | 132 |
| unbound gaps | **0** | **0** |
| unbound paddings | **0** | **0** |
| gaps / paddings bound | 72 / 67 | 2 / 11 |
| clipped text | 0 | 0 |
| nodes past a frame edge | 0 | 0 |
| members outside a section | 0 | 0 |
| section overlaps | 0 | 0 |
| numeric claims | 6, all true | 2, all true |

**Every FIXED child accounted for**, none of them a defect: the site Header
band and Jacob's own two sketch frames (Frame 1, Frame 4, both layoutMode
NONE); library controls at their control size (icons, Close 28x28, the
Market open switch 36x20, Cancel and Save buttons, Retry now, Clear
adjustment); and the rest live inside the four variants of the untouched
Adjustment dialog `25:2901`.

Note the Spots gap/padding denominators fell from 144/211 at the start of
the session to 72/67 — not because bindings were lost but because the
bloated Adjustments card, both logs, the locks card and the desktop Sources
card are gone, replaced by far simpler components. Fewer frames, all bound.

Stopping unrequested changes here. The file is coherent, both screens
render correctly, and further polish would only add things Jacob has to
notice and judge. Polling continues.

2026-10-14, end of night: banner copy back to "Orders still price from the last good tick"; mobile type mode set to Mobile; Rate Changes shows OLD RANGE / NEW RANGE; empty states drawn as components (placement asked on pins); every time in AM/PM (102 texts); locks have three states (Active Info, Released Neutral, Settled Success); Marquee not placed (it moves into the Library Header); the Header check after the publish waits for tomorrow (baseline in tools/pricing/snapshots). Poll loop stopped.

## 2026-10-20 (seventh worker)
- Ruling 171 (pages are the navigation): snapshot tools/pricing/snapshots/pricing-full-tree-pre-ruling171-2026-10-20.json (version 2412499228264905969); deletion list ruling171-wrappers-to-delete-2026-10-20.json. Pages: "──── Screens ────" 401:3502, Spots 0:1, Rates 6:1934; "──── Components (Pricing) ────" 401:3503, Spot cards 401:3504 (Spot Metal Card, Feed Notice, Spot Badge States, Spot Sources, Spot Source Row, Global Default), Metal detail 401:3505 (Metal Spot/Source/Locks/Adjustments/Activity and mobiles, Metal Adjustment, Activity / Empty, Confirmations frame 334:3895), Locks 401:3506, Adjustments 401:3507, Rate table 401:3508, Rate changes 401:3509. Six emptied sections deleted (including the "Draft · for review · 2026-09-12" label section). REST diff: 6771 -> 6765, missing ids are exactly the 6 sections; COMPONENT 51 and SET 5 unchanged; 1976 instances, 0 unresolved; property names unchanged. Fresh 2x renders checked: Spots 1:556, Rates 276:1521, pages Locks and Rate table. Root comment 1974343745 on 1:556.
- Ruling 171 fix pass (Jacob, via orchestrator: one Components divider per screen group; a page or set never repeats its group's name; tidy). Pages now: ──── Screens ──── | Spots | Rates | ──── Components (Spots) ──── | Cards | Metal detail | Locks | Adjustments | ──── Components (Rates) ──── | Table | Changes. Every page laid out from the origin in rows, 200 px gap, rows wrap at 8000 px, TEXT labels within 400 px kept beside their node; positions only. Component set renames (old -> new) are in tools/pricing/snapshots/ruling171-set-renames-2026-10-20.txt and in the reply; variant property names unchanged. REST re-verify after the pass: node and instance counts unchanged, 0 unresolved, property names unchanged. Divider reply 1974355977; update reply 1974364762.
- Twin merge (ruling 169): snapshot tools/pricing/snapshots/pricing-full-tree-pre-twin-merge-2026-10-20.json. 11 pairs merged (variant ids kept; 85 instances: 0 lost, 0 re-pointed, 0 text changes): Metal detail Locks 406:992, Adjustments 406:1053; Locks Row 406:1390, Ledger 406:1766; Adjustments Row 406:1953, Ledger 406:2158; Table Row 406:2633, Edit row 406:2634, Metal card 406:3136; Changes Row 406:3349, Ledger 406:3575. Left separate: head rows, Empty, Loading, Activity empty (no twin). Pages tidied. Fresh 2x renders of 406:3136 and Spots 1:556 checked.

## 2026-12-12

- Page check after the pause: 13 pages, matches handoff section 14; no version since 2026-10-20 21:18Z.
- Item 2, Sources (punch list item 2). Snapshot tools/pricing/snapshots/sources-page-pre-2026-12-12.json; deletion list deletion-list-2026-12-12.json.
  - Row 30:3404 became set Row 411:175 (combineAsVariants; original id kept as State=Live; new 411:148 Degraded, 411:157 Down, 411:166 Off). Badge 'State' next to the name: Live/Success, Degraded/Warning, Down/Danger, Off/Neutral with the Switch off. Meta lines: "14s ago", "Last poll failed 2m ago · retrying", "3 polls failed · last good tick 12:04 PM", "Turned off". Delta +37 as predicted; set fill surface/card.
  - Card 30:3429: Kitco and LBMA rows and their hairlines removed (30:3397, 30:3398, 30:3400, 30:3401; on the list; delta -28 as predicted). Annotation: only sources with a provider (today nFusion) are listed; Kitco and LBMA stay out of the list even if kept as hidden rows.
  - Left for Jacob: Global Default 217:944, the metal Source picker 313:4059 and an Adjustments row still name Kitco/LBMA.
- Item 3, Metal detail chart (punch list item 3). New on page Metal detail 401:3505: Tooltip 413:1518 (Time, Series 1, Series 2 text props, Show series 2; Library Tooltip tokens: surface/highest, border/default, radius/sm, spacing xs/sm/3xs/2xs; swatches chart/series-1 and -2) and set Chart 413:1982 = Range=All 413:1526 (1Y selected, Jan..Dec) and Range=Partial 413:1772 (1W selected, 1M and 1Y State=Disabled, axis Dec 6..Dec 12). Each wraps the latest published Library Chart / Line with Show range, Show points, Show tooltip on, Tooltip slot = 413:1518, series 1 Ask / series 2 Bid (series 1 is the upper line). Description and annotation carry the three rules (disabled chip when no data, x-axis spans the data, formatted date over one line per series).
  - Screens: History 306:3859 (Admin / Pricing — Gold) and 328:4486 (Gold, mobile) swapped from the stale Chart / Line to Chart Range=All, overrides reset, FILL kept; mobile hides tooltip and points.
  - Fresh 2x renders checked: 411:175, 30:3429, 1:556, 413:1982, 306:3859, 328:4486.
  - Root comment 2044921893 on 413:1982 (NEW pin).
- Sync fixes (coordinator relay, from the code side). Chart 413:1982: both variants Show series 2 off and Series 1 name "Bid", so one bid line and no legend (candle data holds bid only; ask later, no visual now). Tooltip 413:1518: defaults "Dec 12 · 12:07 PM", "Gold bid · $2,411.20", Show series 2 false; variant overrides "Sep 15 · 4:00 PM" (All) and "Dec 10 · 6:00 PM" (Partial), "Gold bid · $2,530.00". Current-year dates drop the year (ruling 129); a past year keeps it. Set and Tooltip descriptions and the set annotation updated. Gold screens 306:3859 and 328:4486 inherit. Fresh 2x renders checked: 413:1982, 413:1518, 306:3859, 328:4486. Reply 2044922913 on 2044921893.

## 2026-12-13
- Spot entity screens 306:3451 and 328:4415: the Spot section instances removed, Bid and Ask moved into the Entity Header actions slot as the new local set Quote 421:1452 (Layout=Desktop/Mobile), the Using row removed from the Source component 313:4059, both header instances swapped to the current Library Entity Header so the breadcrumb shows. NEW pin posted on Quote. Deletion list (not deleted): the Spot component 313:4024, 0 instances. Snapshots in tools/pricing/snapshots/spot-header-*-2026-12-13.json. Library gap: the desktop Entity Header has a frame "Assign and buttons" no property hides; it is hidden by override on 306:3516.
- Pass 2 (Jacob: breadcrumb stays top right, figures looked like a column; one Adjustments card): Quote Layout=Desktop 421:1426 now puts "Bid"/"Ask" inline before the amount on the title row and the change lines on the reference row; the Adjustments accordion instances 313:4475 and 328:4767 removed; new set History 423:3804 (Default, Empty) appended to every Adjustment variant (337:3560) under a Divider; Row set 406:1953 gained "Show metal" (default true). NEW pin posted on History. Deletion list (not deleted): Adjustments set 406:1053, 0 instances; Spot 313:4024, 0 instances.
- Reference line on both spot entity headers (I306:3516;848:15, I328:4430;848:56): "nFusion · last updated 14s ago" (Jacob: no "Source" word, "last updated" for "last tick"). Third header layout: Quote Layout=Inline 425:1251 in the Entity Header identity slot; the right column holds only the breadcrumb; Quote Layout=Desktop 421:1426 now unused (deletion list).
- Pass 5 (spot header fifth layout, spot banners, Kitco/LBMA, unused components). FIFTH HEADER: desktop spot header 306:3516 has the breadcrumb top right and one Bid-left / Ask-right row under it; Quote set 421:1452 = Layout=Desktop 440:5659 (new; FIXED width bound to breakpoint/xs 304, a stand-in for a quote width token of 308) + Layout=Mobile 421:1439 (look unchanged). Two variants that differ only in width, because a nested instance inside the Library Entity Header ignores a width override. The Quote Mobile labels shared one override key and were replaced (439:5715, 439:5716). Left for Jacob: the Spot Metal Card 31:7599 label is Micro/Medium against the header's Micro/Regular, and its change line Tag=Micro against Tag=Small. SPOT BANNERS: Feed Notice 9:1935 (page Feed 407:3) is State x Layout, 13 states x 2 (worker additions, not yet approved: No price, Feed off, ranked above Down); Stale all copy now "No tick for 4m. Orders still price from the last good tick." with View sources (code has Retry now). Adjustments Notice 442:5674 (page Adjustments 401:3507), 9 states x 2 (worker addition: Split); 9:1942 and 350:3057 moved in as State=Several with ids and screen overrides kept. Board "Banner states" 452:5955 on page Feed with Held / Needs API badges and the rules; root comment 2045194728 on 9:1935. Needs API: Unfreeze all (no bulk endpoint), Restored. KITCO AND LBMA REMOVED (Jacob, staging-fixes item 13): Global Default 217:944 chips 301:1435 and 324:2839, Source picker chip 317:4016; Confirm 334:3896 reads "Turn off nFusion?"; Adjustments Table Silver rows say nFusion; Sources Card 30:3429 description rewritten; search count 0. UNUSED COMPONENTS DELETED on Jacob's word (deletion-list-unused-2026-12-13.json, pre-snapshot pricing-full-pre-unused-delete-2026-12-13.json): Spot 313:4024, Adjustments set 406:1053, Quote Desktop (pass 2) 421:1426, Quote Inline 425:1251, Quote Column 428:1196. Final counts COMPONENT 98, SET 18, SECTION 0, INSTANCE 1577, 0 unresolved. Not deleted, 0 instances, for Jacob: Badge 342:3565, Activity empty 369:4883, Empty 339:3512, Loading 339:3802, Empty 339:3706, Empty 369:4904. Seen, not changed: the mobile Spots screen's Admin Header shows Inventory sample text; a stray "???" in the desktop Spots Adjustments panel. Gaps: no quote-row width token; Button has no Loading state; no registry glyph for stale, market closed, frozen, restored, freeze / unfreeze.
- Pass 6 (Timeline accordion, chart curve, unused components, mobile Spots header). TIMELINE (staging-fixes items 33, 53; NEW, not yet approved): Chart set 413:1982 is now Range x Open. Range=All/Partial, Open=True keep their ids (413:1526, 413:1772). They are cards like Activity: Library Accordion header "Timeline" (469:7204, 469:7440), Body holding the chart instance 413:1527 / 413:1773 with its own title hidden, chrome removed and top padding 0. New closed variants 470:6347 (1Y) and 470:6359 (1W) show the change in the mid, "+$468.00 (20.72%)", with the Amount part (Tag=Body, text/success) and the range in text/muted. The samples board 470:6371 holds a down sample "-$12.60 (0.52%)" in text/danger and the closed state at mobile width. The Gold screens 306:3859 and 328:4486 show the open state; stale chrome overrides were reset. Root comment 2045238808 on 470:6347. CHART CURVE: not drawable here. The line, the y sample and the points are Library Chart / Line geometry, and Figma refuses vector and position overrides in an instance ("cannot be overridden in an instance: vector-data"). The rest point is already chart/series-1. Library ask with monotone path data: tools/pricing/snapshots/library-ask-chart-line-monotone-2026-12-13.txt. UNUSED COMPONENTS DELETED on Jacob's "Delete." (item 47): Badge 342:3565, Activity empty 369:4883, Empty 339:3512, Loading 339:3802, Empty 339:3706, Empty 369:4904. Each had 0 instances, 0 swap references, was unpublished and in no set. List: deletion-list-unused-2026-12-13b.json; pre-snapshot: pricing-full-pre-unused-delete-2026-12-13b.json. The REST loss audit is clean. MOBILE HEADERS: Spots 303:2556 reads Admin › Pricing › Spots, "64 locks · 8 adjustments", Lock status: Active, Metal: All metals (selects Filled), with no New lot action. Rates 304:3461 reads Admin › Pricing › Rates. "???" 202:2279 (Frame 4 in Frame 3 on 1:556) is Jacob's own wireframe label from 2026-10-09/10 (pin 1960981683), left as it is. Counts COMPONENT 98 -> 94, SET 18, SECTION 0, INSTANCE 1577 -> 1563. Library asks: monotone Chart / Line series, resting points at full colour, a Chart / Line Show title boolean, an Accordion trailing slot, and an Admin Header / Mobile action row that collapses when hidden.

## 2026-12-13 (pass 7, item 68)

The meta line in the two Gold Entity Header instances drew at 12 px because the nested Text instance was set to variant Tag=Micro. The Library main Meta (444:5950 desktop, 444:5970 mobile) uses Tag=Small (Small/Regular, 13 px, line height 19.5). The case was a variant property, not a text-style override on a text node. I set Tag back to Small with setProperties on the desktop node I306:3516;848:17 and the mobile node I328:4430;848:58. Emphasis stays Subtle. The text "12 active locks" did not change. Meta fontSize and lineHeight, desktop and mobile: 12 and 17.4 before, 13 and 19.5 after. Meta box height: 18 before, 20 after. Header 306:3516 (desktop): 153 px before, 155 px after, which matches the code header. Header 328:4430 (mobile): 285 px before, 287 px after. Each batch had a predicted node delta of 0 on the Spots page and the asserted delta was 0. Counts before and after, whole file, settled with two equal reads: COMPONENT 94 and 94, COMPONENT_SET 18 and 18, SECTION 0 and 0, INSTANCE 1563 and 1563. Fresh REST renders at scale 2 show the meta line present, not clipped and not overlapping. Figma side effects: when the variant changed, Figma renamed each nested layer from Text to Meta and added a name override; I set both layer names back to Text, and the name flag stays in the override list. The stale entry I306:3516;893:441 lost its height and width flags; that id has no node in the instance tree and nothing visible changed. Listed and left: no other Entity Header instance exists in this file (searched all 13 pages, only 306:3516 and 328:4430). The override I306:3516;1134:583 and the Show buttons and Show action row properties were not touched. Snapshots: tools/pricing/snapshots/meta-tag-pre-2026-12-13.json and meta-tag-post-2026-12-13.json.

Orchestrator check, pass 7: fresh REST render of 306:3516 shows the meta line at Small with nothing clipped; the version-history loss audit shows no node gone in a window after 2026-12-14T02:40Z.

Pass 2026-12-14b (Pricing). WHAT: the spot card quote takes the header quote's label style (item 88). Spot Card set 31:7599. Labels 31:7654, 31:7657, 333:3379, 333:3384, 338:4026, 338:4031: Micro / Medium to Micro / Regular. Amount Tag Micro to Small on 100:4103, 100:4108, 333:3382, 333:3387, 338:4029, 338:4034. Card 332x215 to 332x217; mobile cards 358x213 to 358x215. Eight green fill overrides applied again on the placed Up cards 1:561, 1:564, 303:2803, 303:2896 at `;612:5`. Ruling 178 scan: 0 hits in 12 files. `Show action row` is absent in Pricing because the Library update is not accepted there (Library set 849:41 published 2026-12-14 06:23:41Z; Pricing last saved 06:03:25Z), so the 306:3516 swap waits. Counts equal before and after; nothing deleted. Snapshots: tools/pricing/snapshots/spot-card-quote-{pre,post}-2026-12-14b.json, spot-card-rows-{pre,post}-2026-12-14b.json, node-counts-{pre,post}-2026-12-14b.json.

Orchestrator check, pass 2026-12-14b: the pre and post render of the card rows shows the label weight and the change figure size changed and nothing else; the version-history loss audit shows no node gone.
- Pass 2026-12-14e (undrawn states). WHAT: nothing kept. A Rate row 487:4046 was added to Activity main 313:4312 (+7 main, +14 on Spots), then removed because the mobile screen 328:4415 clipped a time; the main equals its pre snapshot, desktop screen 306:3451 AE 0, counts 94/18/0/1563/6226 unchanged. Finding: the mobile Activity instance 328:4804 has one sublayer id for the Who and When of every row (`I328:4804;694:25281`), so its right column is unstable (it drew "Dana Whitfield" four times before the pass and draws "Marcus Reed" four times after; AE 2328 against the old render, right column only; old render kept in the pass scratch folder). The remote icon import `percent` 487:1165 stays in the file's imports. Loss audit: 0 gone. No pin. Pass 2026-12-14f repairs the instance, changes the "feed recovered" row to a title the product shows, then adds the row.
- Pass 2026-12-14f (Pricing). WHAT: Activity card (main 313:4312). The eight Who/When texts shared one override key (694:25281), so after an instance resize all resolved to one node: the mobile card showed one name four times and no time. Each row now has its own Who and When (new nodes 495:1165 to 495:1172, same style and variables); the eight old nodes are hidden and renamed "(old, shared id, hidden)", not deleted (313:4338, 313:4339, 313:4347, 313:4348, 313:4354, 313:4355, 313:4363, 313:4364). Source row title is now "nFusion made the default source", Who "Dana Whitfield" (the title `activity.sql` gives). Rate row added after it (496:1165, Percent icon, "Rate changed: scrap 0.9 to 0.92", Dana Whitfield, Sep 9, 4:20 PM). Lock row title not changed (the quantity question is open). Counts: Metal detail 1018 -> 1033, Spots 1919 -> 1933; each screen grew 56 px. WHY: the Rate row was not drawn, the feed-health row is not an activity, and pass 14e found the mobile defect. OPEN: delete the eight hidden nodes (deletion list: the eight ids above; proof: a scratch copy with them deleted renders with AE 0 against the hidden form); layer names still say "ozt" (lock row, Rates).

Orchestrator check, pass 2026-12-14f: my own 2x renders of main 313:4312 and mobile instance 328:4804 show five rows, each with its own name and time, no clipped text; the version-history loss audit shows no node gone after the last version.

Pass 2026-12-14g (Pricing). WHAT: sample text only, 0 nodes added, moved, hidden, renamed or resized, every page keeps its node count. Setters "Marcus Reed" -> "Marisol Lopez" (30 nodes) and "Priya Raman" -> "Pedro Gonzalez" (23 nodes); no initials avatar exists in this file. 40 sign hyphens before "$" or a digit -> U+2212 "−" (Spots, Metal detail, Adjustments; 48 nodes now hold "−"); no decimals changed. WHY: audit F2-10, F2-18. LEFT: hidden "Marcus Reed" at 313:4354; order ids with hyphens untouched; Feed and Adjustments sentences use one decimal ("−1.0%") while Spots and Metal detail use two ("−0.20%"). Checked by the orchestrator: own renders and the loss audit (0 lines gone); the node counts are the worker's.
