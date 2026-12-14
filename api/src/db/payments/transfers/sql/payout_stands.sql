-- Whether any payout row of the order stands: a row past Not sent that is not
-- Failed has paid, or is paying, the order's money to a bank. Every row of the
-- order counts, not the newest one only.
SELECT EXISTS (
  SELECT 1 FROM payments.transfers
   WHERE order_id = $1
     AND kind = 'payout'::payments.transfer_kind
     AND state NOT IN ('Not sent', 'Due', 'Failed')
) AS stands
