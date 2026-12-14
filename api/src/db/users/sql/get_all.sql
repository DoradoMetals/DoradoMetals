-- $1 viewer_id: an employee's id scopes the list to their customers (ruling
-- 155), NULL for an owner.
SELECT u.id,
       u.email,
       u.name,
       u.phone_number,
       u."createdAt"     AS created_at,
       u."updatedAt"     AS updated_at,
       u."emailVerified" AS email_verified,
       u.image,
       u.role,
       u.dorado_funds,
       u."isAnonymous",
       u.banned,
       u."banReason"  AS ban_reason,
       u."banExpires" AS ban_expires,
       u.assigned_to_id,
       u.notes,
       u.deletion_requested_at,
       u.sms_consent_at,
       u.sms_consent_method,
       /*__customer_state__*/ AS customer_state,
       (SELECT count(*) FROM orders.orders o WHERE o.user_id = u.id) AS orders_count,
       (SELECT count(*) FROM orders.orders o
         WHERE o.user_id = u.id
           AND /*__order_state__*/ NOT IN ('Completed', 'Cancelled')) AS open_orders_count,
       /*__last_contact__*/ AS last_contact,
       (SELECT count(*) FROM reviews.reviews rv WHERE rv.user_id = u.id) AS review_count,
       (SELECT round(avg(rv.rating), 2) FROM reviews.reviews rv
         WHERE rv.user_id = u.id AND rv.rating IS NOT NULL) AS review_rating_avg
  FROM auth.users u
 WHERE ($1::uuid IS NULL OR u.assigned_to_id = $1::uuid)
 ORDER BY u.role, u.id
