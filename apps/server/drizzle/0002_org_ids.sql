-- The organisations a caller reads and writes, as a set: in core, the one in app.org. An edition
-- that lets a caller see more replaces this one function. The policy reads it through
-- `= any (array(select …))` written in place, so Postgres computes the set once per statement; a
-- function wrapping that subquery is never inlined and would run it again for every row.
-- A table added later with an org_id enables and forces row-level security and creates the policy
-- `org` with this same USING and WITH CHECK; db/rls.test.ts fails until it has them.
CREATE FUNCTION app.org_ids() RETURNS SETOF text
  LANGUAGE sql STABLE
  AS $$ SELECT current_setting('app.org', true) $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'org'
  LOOP
    EXECUTE format(
      'ALTER POLICY org ON %I USING (org_id = ANY (ARRAY(SELECT app.org_ids()))) '
      'WITH CHECK (org_id = ANY (ARRAY(SELECT app.org_ids())))',
      t
    );
  END LOOP;
END $$;
--> statement-breakpoint
DROP FUNCTION app.org_visible(text);
