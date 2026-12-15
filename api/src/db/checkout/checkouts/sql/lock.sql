-- Takes the checkout's row lock for the rest of the caller's transaction.
SELECT id, user_id, direction, payment_method_id, payment_details_id,
       recipient_address_id, fulfillment_id
  FROM checkout.checkouts
 WHERE id = $1
   FOR UPDATE
