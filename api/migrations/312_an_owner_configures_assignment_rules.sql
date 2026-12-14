-- AN OWNER CONFIGURES ASSIGNMENT RULES.
--
-- Ruling 156: new leads, orders and customers are auto-assigned by a rule an
-- owner configures. One rule per subject kind, a strategy and an enabled
-- flag; the members are the employees the rule may pick, each with a weight
-- (round robin visits a member weight times per lap).
--
-- Written as 297 on the roles lane and renumbered 312 when the lane was
-- brought onto dev (genesis covers 002-310).
--
-- Two new tables and two enum types; no existing row is read or written.
-- `exchange` is untouched.

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'assignment_subject_kind' AND n.nspname = 'crm'
  ) THEN
    CREATE TYPE crm.assignment_subject_kind AS ENUM ('lead', 'order', 'customer');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'assignment_strategy' AND n.nspname = 'crm'
  ) THEN
    CREATE TYPE crm.assignment_strategy AS ENUM ('round_robin', 'least_open', 'fixed');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS crm.assignment_rules (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  subject_kind crm.assignment_subject_kind NOT NULL,
  strategy crm.assignment_strategy NOT NULL,
  enabled boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  created_by_id uuid,
  updated_by_id uuid,
  CONSTRAINT assignment_rules_pkey PRIMARY KEY (id),
  CONSTRAINT assignment_rules_one_per_kind UNIQUE (subject_kind),
  CONSTRAINT assignment_rules_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES auth.users(id),
  CONSTRAINT assignment_rules_updated_by_id_fkey FOREIGN KEY (updated_by_id) REFERENCES auth.users(id)
);

CREATE TABLE IF NOT EXISTS crm.assignment_rule_members (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  rule_id uuid NOT NULL,
  employee_user_id uuid NOT NULL,
  weight integer DEFAULT 1 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  created_by_id uuid,
  updated_by_id uuid,
  CONSTRAINT assignment_rule_members_pkey PRIMARY KEY (id),
  CONSTRAINT assignment_rule_members_once UNIQUE (rule_id, employee_user_id),
  CONSTRAINT assignment_rule_members_weight_positive CHECK (weight > 0),
  CONSTRAINT assignment_rule_members_rule_fk FOREIGN KEY (rule_id) REFERENCES crm.assignment_rules(id) ON DELETE CASCADE,
  CONSTRAINT assignment_rule_members_employee_fk FOREIGN KEY (employee_user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT assignment_rule_members_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES auth.users(id),
  CONSTRAINT assignment_rule_members_updated_by_id_fkey FOREIGN KEY (updated_by_id) REFERENCES auth.users(id)
);

CREATE INDEX IF NOT EXISTS assignment_rule_members_employee
  ON crm.assignment_rule_members USING btree (employee_user_id);

CREATE OR REPLACE TRIGGER audit_stamp BEFORE INSERT OR UPDATE ON crm.assignment_rules
  FOR EACH ROW EXECUTE FUNCTION public.audit_stamp();
CREATE OR REPLACE TRIGGER audit_stamp BEFORE INSERT OR UPDATE ON crm.assignment_rule_members
  FOR EACH ROW EXECUTE FUNCTION public.audit_stamp();
