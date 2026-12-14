-- The leads list as CSV, header first, every match in the list's order.
-- $1..$9 are the filters (filter.sql; $9 the viewer), $10 sort, $11 direction
-- (as get_all).
-- Estimated value is pricing's and stays off the export. A field is quoted
-- and its quotes doubled. A text field that starts with =, +, -, @, a tab or
-- a carriage return gets an apostrophe in front so a spreadsheet shows it as
-- text; a plus sign followed by digits only (a phone number) is left as it
-- is. The rule is the one CASE in `cells`, applied to the six text fields.
WITH filtered AS (
  SELECT id, number, name, phone, email, created_at, source_id, assigned_to_id,
         CASE WHEN archived_at IS NOT NULL THEN 'Archived'
              ELSE /*__lead_stage__*/ END AS status
    FROM leads.leads
   WHERE /*__lead_filter__*/
),
matched AS (
  SELECT f.*, s.label AS source_label, u.name AS assigned_to_name
    FROM filtered f
    LEFT JOIN leads.sources s ON s.id = f.source_id
    LEFT JOIN auth.users u ON u.id = f.assigned_to_id
),
lines AS (
  SELECT row_number() OVER (
           ORDER BY
             CASE WHEN $10 = 'name' AND $11 = 'asc' THEN lower(m.name) END ASC,
             CASE WHEN $10 = 'name' AND $11 = 'desc' THEN lower(m.name) END DESC,
             CASE WHEN $10 = 'created' AND $11 = 'asc' THEN m.created_at END ASC,
             m.created_at DESC,
             m.id DESC
         ) AS position,
         concat_ws(',',
           cells.field[1],
           cells.field[2],
           cells.field[3],
           cells.field[4],
           cells.field[5],
           '"' || m.status || '"',
           cells.field[6],
           '"' || to_char(m.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') || '"'
         ) AS line
    FROM matched m
   CROSS JOIN LATERAL (
     SELECT array_agg(
              '"' || replace(
                CASE WHEN left(t.value, 1) IN ('=', '+', '-', '@', E'\t', E'\r')
                          AND t.value !~ '^\+[0-9]+$'
                     THEN '''' || t.value
                     ELSE t.value END,
                '"', '""') || '"'
              ORDER BY t.n) AS field
       FROM unnest(ARRAY[m.number, m.name, coalesce(m.phone, ''), coalesce(m.email, ''),
                         coalesce(m.source_label, ''), coalesce(m.assigned_to_name, '')])
            WITH ORDINALITY AS t(value, n)
   ) cells
)
SELECT 'number,name,phone,email,source,status,assigned_to,created_at' || E'\n'
       || coalesce(string_agg(line, E'\n' ORDER BY position), '') || E'\n' AS csv
  FROM lines
