-- The link that holds a payment method. A method belongs to one link at a
-- provider, whoever's link it is.
SELECT * FROM payments.bank_links
 WHERE provider = $1 AND payment_method_id = $2
 LIMIT 1
