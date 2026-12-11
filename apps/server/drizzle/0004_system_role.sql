CREATE INDEX "api_key_org" ON "api_key" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "invite_org" ON "invite" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "password_reset_org" ON "password_reset" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "push_subscription_org" ON "push_subscription" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "session_org" ON "session" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "user_org" ON "user" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "event_org" ON "event" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "event_comment_org" ON "event_comment" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "interval_org" ON "interval" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sensor_change_org" ON "sensor_change" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "telemetry_org" ON "telemetry" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "trip_comment_org" ON "trip_comment" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "trip_note_org" ON "trip_note" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "unit_group_org" ON "unit_group" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "unit_group_member_org" ON "unit_group_member" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "vehicle_org" ON "vehicle" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "media_org" ON "media" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "recording_org" ON "recording" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "sd_request_org" ON "sd_request" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "share_link_org" ON "share_link" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "story_comment_org" ON "story_comment" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "audit_org" ON "audit" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "batch_queue_org" ON "batch_queue" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "calc_state_org" ON "calc_state" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "data_usage_org" ON "data_usage" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "layout_org" ON "layout" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "tool_call_org" ON "tool_call" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "dashboard_org" ON "dashboard" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "dashboard_share_org" ON "dashboard_share" USING btree ("org_id");
--> statement-breakpoint
-- A second role beside fs_app. `fs_system` is what `acrossOrgs` runs as: it reads and writes every
-- organisation's rows, for the lookups that find out whose a row is. The login role owns the tables,
-- and row-level security is forced on them, so the owner is held by the policies like anyone else
-- and only a role a policy names sees past an organisation. Neither role has BYPASSRLS. The login
-- role may `set role` to both. It does not inherit fs_system, or `system` would apply to it as a
-- member and a connection that never set a role would read every organisation; it is used directly
-- only by migrations, which change tables and read no rows.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_system') THEN
    CREATE ROLE fs_system NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT fs_system TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO fs_system;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO fs_system;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fs_system;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fs_system;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fs_system;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO fs_system;
--> statement-breakpoint
-- A table added later with an org_id also forces row-level security and creates the policy `system`
-- below; db/rls.test.ts fails until it has them.
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'org'
  LOOP
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY system ON %I FOR ALL TO fs_system USING (true) WITH CHECK (true)', t
    );
    EXECUTE format(
      'COMMENT ON POLICY org ON %I IS %L', t,
      'Reads and writes are held to app.org_ids(): a row is written only into an organisation the caller can read. fs_system has its own policy.'
    );
  END LOOP;
END $$;
--> statement-breakpoint
-- The organisation table is guarded by the id itself. fs_app reads the rows the caller may see and
-- writes none (it holds no write privilege); the list of every organisation is for fs_system.
ALTER TABLE organization ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE organization FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org ON organization FOR SELECT TO fs_app
  USING (id = ANY (ARRAY(SELECT app.org_ids())));
--> statement-breakpoint
CREATE POLICY system ON organization FOR ALL TO fs_system USING (true) WITH CHECK (true);
--> statement-breakpoint
COMMENT ON FUNCTION app.org_ids() IS 'The organisations a caller reads and writes. The policy org of every table with an org_id takes this set for USING and for WITH CHECK alike, so a write is refused unless its org_id is in the set: in core the one in current_setting(''app.org''). An edition that widens the set widens writes with it. The enterprise edition relies on this; changing either clause changes what a caller can write.';
