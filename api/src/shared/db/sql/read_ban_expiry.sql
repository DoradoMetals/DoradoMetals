-- A text read as the type of the auth.users "banExpires" column (timestamp
-- without time zone), by itself, with no table. The text is the parameter.
SELECT $1::timestamp without time zone::text AS expiry
