ALTER TABLE "audit" ADD COLUMN "actor_kind" text DEFAULT 'person' NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_target" ON "audit" USING btree ("target","at");