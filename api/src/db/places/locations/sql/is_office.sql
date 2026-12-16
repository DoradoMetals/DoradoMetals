SELECT EXISTS (
  SELECT 1
    FROM places.locations l
   WHERE l.id = $1
     AND /*__office__*/
) AS office
