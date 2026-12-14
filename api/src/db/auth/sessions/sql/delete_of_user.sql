DELETE FROM auth.sessions
 WHERE "userId" = $1
   AND ($2::uuid IS NULL OR id <> $2)
