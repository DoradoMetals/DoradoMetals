# Spot banners: every state

Jacob, 2026-12-13: *"Not seeing this in the spots figma. I just want all
possible states documented and componentized within figma, so the code doesn't
have gaps. Like that stale feed banner should have different states, same with
the active adjustments."* Ruling 175: catalogued and drawn before built.

Today the Spots page draws two banners through `FeedNotice.tsx`
(`frontend/app/admin/pricing/spots/_components/`), each with one state:

- **Stale feed** (danger): "Spot feed stale" · "Orders still price from the
  last good tick." Shown when `board.paused` (metals whose state is `stale`)
  is not empty. Action: Freeze all.
- **Adjustments active** (warning): "Adjustments active · {metals}" ·
  "{metal} {amount} … on {source}". Shown when an unexpired adjustment has
  scope `Active` and mode `adjust`. Action: Review.

## What the data already holds

- Board (`api/src/db/spots/sql/board.sql`): `market_open`, `next_market_open`,
  `paused` (stale metal ids), each spot's `state` and `last_tick_at`.
- Source (`api/src/db/spots/sources/sql/view.sql`): health `Live`,
  `Degraded` (a failed poll, or no tick inside the stale window), `Down`
  (three failed polls or never ticked), `Off`; status `Live`, `Standby`,
  `Off`; `failed_polls`, `last_tick_at`, `last_error`.
- Adjustment (`api/src/db/spots/adjustments/sql/view.sql`): mode `adjust` or
  `freeze`; scope `Active` or `Dormant`; `expires_at`,
  `expires_at_market_open`, `expired`; `reason`; frozen bid and ask.

## States to draw (Pricing file, Components (Spots) › Cards)

Two component sets, each with a Layout axis (Desktop, Mobile) and a State
axis. The worker checks every state against the SQL above and marks it
**held** (the data can produce it today) or **needs API**. Wording follows
the two banners that exist; figures in the copy are examples.

**Feed Notice**

| State | Intent | Title · message | Actions |
|---|---|---|---|
| Stale · one metal | danger | "Gold feed stale" · "No tick for 4m. Orders still price from the last good tick." | Freeze Gold, View source |
| Stale · several metals | danger | "Gold and Silver feeds stale" · same message | Freeze all, View sources |
| Stale · every metal | danger | "Spot feed stale" · same message (today's banner) | Freeze all, View sources |
| Source degraded | warning | "nFusion degraded" · "Last poll failed 2m ago. Retrying." | View source |
| Source down | danger | "nFusion down" · "3 polls failed. Last good tick 12:04 PM." | Freeze all, View source |
| Market closed | info | "Market closed" · "Prices hold at the last tick. Opens Sun 6:00 PM." | none |
| Frozen · one metal | info | "Gold frozen" · "Frozen by Jacob at 12:10 PM, until market open. Reason: Spot feed stale." | Unfreeze |
| Frozen · several or all | info | "Prices frozen · Gold, Silver" · same message | Unfreeze all, Review |
| Action running | as its state | the button shows its loading state; the other is disabled | |
| Action failed | danger | "Could not freeze prices" · "Nothing changed. Try again." | Try again |
| Feed restored | success | "Feed restored" · "Ticks resumed at 12:14 PM." (needs API or client memory of the last state) | Dismiss |

Rules to show on the page as an annotation: one feed banner at a time, worst
first (down, stale, degraded, frozen, closed); a stale metal while the market
is closed shows Market closed, not Stale; the banner is not dismissable while
its cause stands.

**Adjustments Notice**

| State | Intent | Title · message | Actions |
|---|---|---|---|
| One metal | warning | "Adjustment active · Gold" · "Gold +$5.00 on nFusion." | Review |
| Several metals | warning | "Adjustments active · Gold, Silver" · "Gold +$5.00 and Silver −1.0% on nFusion." | Review |
| Every metal (global default) | warning | "Adjustment active · all metals" · "+0.5% on nFusion." | Review |
| With an end | warning | message ends "Ends at market open." or "Ends 4:00 PM." | Review |
| No end | warning | message ends "Until removed." | Review |
| Long list (mobile) | warning | the metals line clips to one line with "+2 more" | Review |
| Dormant only | none | no banner (the adjustment is on a source not in use); the row badge says Dormant | |
| Expired only | none | no banner | |

A freeze is a Feed Notice state (Frozen), never an Adjustments Notice state.

## Then

The state catalogue's "Spot feed notice" entry takes the node ids. The code
follows the sets in a lane (tests first), and the "needs API" states wait for
their data.
