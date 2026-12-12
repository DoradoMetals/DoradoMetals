-- ONE LOT'S ESTIMATED VALUE, as a correlated expression. `li` is the
-- inventory.lots row and `o` the orders.orders row it is substituted beside.
--
-- The per-lot term of order_value.sql: content x premium x spot x quantity
-- for a catalogue lot, with the same direction-aware spot (bid for a
-- purchase, ask for a sale; the order's frozen row once locked, the live feed
-- until then). The lines of a card add up to its estimate. A lot with no
-- content, no premium or no spot to price it has no value rather than $0, so
-- the card shows a dash instead of a wrong number.
(CASE WHEN li.content IS NULL OR li.premium IS NULL THEN NULL
      ELSE li.content * li.premium
           * (SELECT CASE WHEN o.direction = 'sale'
                            THEN CASE WHEN o.spots_locked THEN COALESCE(eos.ask, esp.ask)
                                      ELSE esp.ask END
                            ELSE CASE WHEN o.spots_locked THEN COALESCE(eos.bid, esp.bid)
                                      ELSE esp.bid END END
                  FROM (SELECT 1) one
                  LEFT JOIN orders.spots eos ON eos.order_id = o.id AND eos.metal_id = li.metal_id
                  LEFT JOIN spots.resolved esp ON esp.metal_id = li.metal_id)
           * CASE WHEN li.bullion_id IS NULL THEN 1 ELSE li.quantity END
 END)
