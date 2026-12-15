-- The intake setting is gone: alerts decide what reaches the board, so its stored row goes too.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
DELETE FROM "setting" WHERE "key" = 'intake';--> statement-breakpoint
RESET ROLE;
