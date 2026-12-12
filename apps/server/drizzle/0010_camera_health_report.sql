-- The Camera health starter shows the camera's status and its worst reason, which every unit answers
-- with, in place of the card and lens columns. A starter somebody edited is left as they left it.
-- The role is reset at the end: the migrator runs every pending file in one transaction.
SET LOCAL ROLE fs_system;--> statement-breakpoint
UPDATE "saved_report" SET "query" = jsonb_set("query", '{columns}', '["unit","onlineShare","quietHours","clips","events","cameraStatus","cameraReason","dataBytes","lastSeen"]'::jsonb)
  WHERE "id" = 'camera_health'
  AND "query"->'columns' = '["unit","onlineShare","quietHours","clips","events","sd","obstructed","dataBytes","lastSeen"]'::jsonb;--> statement-breakpoint
RESET ROLE;
