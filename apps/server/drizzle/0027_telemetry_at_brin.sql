DROP INDEX "telemetry_at";--> statement-breakpoint
CREATE INDEX "telemetry_at" ON "telemetry" USING brin ("at");