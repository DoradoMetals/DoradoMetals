-- An order as a mail addressee: its user's email and name; no row when the order has no user.
SELECT jsonb_build_object(
         'order_id', o.id,
         'user_id', u.id,
         'email', u.email,
         'name', u.name
       ) AS content
  FROM orders.orders o
  JOIN auth.users u ON u.id = o.user_id
 WHERE o.id = $1
