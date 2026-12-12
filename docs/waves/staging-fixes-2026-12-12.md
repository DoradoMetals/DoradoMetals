# Staging fixes, 2026-12-12

Jacob, from staging screenshots, 2026-12-12. Every UI change lands in Figma
first (ruling 154); the code lanes build to the node. Tests first (153).

## Pricing

1. **Trend lines.** The spot card sparklines are noisy and wrong. They are
   drawn from the candle series for the card's period (the 1D candles by
   default), downsampled to the sparkline's point budget in SQL, never from
   raw ticks. The Library Sparkline component is the shape.
2. **Sources we do not have.** The Sources card lists Kitco and LBMA, which
   have no provider. Jacob decides delete (migration removing the two seed
   rows; they hold no ticks) or hide (a `provider` the API knows about, the
   list showing only those). A source row shows the feed health as a status
   badge (Live, Degraded after a failed poll, Down after three).
3. **Chart ranges and tooltip.** 1D, 1W, 1M, 1Y chips are enabled only where
   the candle series has data for that range; the x-axis spans the data,
   not the calendar; the tooltip label is a formatted date and time
   (locale, no raw epoch), one line per series.
4. **Activity.** Feed poll failures and recoveries are not activity. The
   Pricing activity feed shows admin actions only (source switched, override
   set, lock placed, rate changed); feed health lives on the source row and
   in `spots.source_events` for the audit, not in the feed. The repeated
   `ETIMEDOUT` / `ENETUNREACH` to the nFusion IPv6 address is a connectivity
   bug: the nFusion client resolves IPv4 first (dns result order) and retries
   once before recording a failure.

## People

5. **Activity rows.** "Note added · null · 9 weeks ago" with a "?" icon: the
   actor falls back to "System" when there is none, every timeline kind has
   its icon (note, call, text, email, estimate, assignment, status), and the
   feed defaults to the last 7 days with "View more" for older.

## Orders

6. **Order card.** The customer name is the headline and the order number
   the muted line under it (swapped from today). The whole card is the link
   to the order; the lots area is not part of the hit target (its own
   actions stay), and the selection checkbox stays independent. Hover state
   on the card. Figma: Orders file, Cards page, Card set.

## Lanes

- `pricing-fixes`: items 1 to 4 (API: candle downsampling read, source
  health, activity filter, nFusion IPv4; frontend: sparkline, chart ranges
  and tooltip, sources card badge, activity).
- `people-orders-fixes`: items 5 and 6.
- Figma worker: items 2 (badge on the source row), 3 (disabled range chips),
  5 (activity row icons and System actor), 6 (card headline swap, hover,
  hit-target annotation) before the lanes build those parts.
