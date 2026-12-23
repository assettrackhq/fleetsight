-- Alert email actions are the only mail about alarms, so the choice of digest or urgent letters leaves
-- each person's stored preferences, with the two cursors only those letters moved. A person in the
-- trash comes back as they were stored, so their snapshot loses the choice too. Both tables carry an
-- org_id: without the role the updates would change no row and report nothing.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "user" SET "notifying" = "notifying" - 'mail' WHERE "notifying" ? 'mail';--> statement-breakpoint
UPDATE "trash" SET "rows" = "rows" #- '{user,0,notifying,mail}'
  WHERE "kind" = 'person' AND "rows" #> '{user,0,notifying}' ? 'mail';--> statement-breakpoint
RESET ROLE;--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "alerted_up_to";--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "critical_up_to";
