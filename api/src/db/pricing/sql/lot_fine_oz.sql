-- ONE LOT'S FINE CONTENT IN TROY OUNCES, as a correlated expression. `li` is
-- the inventory.lots row it is substituted beside. A catalogue lot counts its
-- quantity, a scrap lot its content once - the weighing selection.sql and
-- order_value.sql use, so a card's lot line and its total agree. NULL when the
-- lot has no content yet.
(CASE WHEN li.content IS NULL THEN NULL
      WHEN li.bullion_id IS NULL THEN li.content
      ELSE li.content * li.quantity END)
