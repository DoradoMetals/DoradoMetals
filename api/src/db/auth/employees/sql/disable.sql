-- Disables an employee's row, if they have one, when they leave the staff.
-- A customer who never was staff gets no row.
UPDATE auth.employees SET enabled = false WHERE user_id = $1
