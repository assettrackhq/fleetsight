CREATE TABLE "api_key" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"created_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"actions" jsonb NOT NULL,
	"expires_at" timestamp (3) with time zone,
	"last_used_at" timestamp (3) with time zone,
	"revoked_at" timestamp (3) with time zone,
	CONSTRAINT "api_key_hash_unique" UNIQUE("hash")
);
--> statement-breakpoint
CREATE TABLE "invite" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"accepted_at" timestamp (3) with time zone,
	CONSTRAINT "invite_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "password_reset" (
	"org_id" text NOT NULL,
	"user_id" text PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "password_reset_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "push_subscription" (
	"org_id" text NOT NULL,
	"endpoint" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"org_id" text NOT NULL,
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secret" text,
	"totp_backup_hashes" jsonb,
	"appearance" jsonb,
	"notifying" jsonb,
	"alerted_up_to" timestamp (3) with time zone,
	"critical_up_to" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp (3) with time zone,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "event" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"ident" text NOT NULL,
	"vehicle_id" text,
	"type" text NOT NULL,
	"severity" integer DEFAULT 0 NOT NULL,
	"confidence" double precision,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"received_at" timestamp (3) with time zone NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"speed_kmh" double precision,
	"channel" integer,
	"alarm_no" text,
	"source" text DEFAULT '' NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"on_board" boolean DEFAULT true NOT NULL,
	"ingested_at" timestamp (3) with time zone,
	"review_status" text DEFAULT 'new' NOT NULL,
	"review_at" timestamp (3) with time zone,
	"assignee_id" text,
	"outcome" text,
	CONSTRAINT "event_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "event_comment" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'comment' NOT NULL,
	"body" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "interval" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"type" text NOT NULL,
	"severity" text DEFAULT 'LOW' NOT NULL,
	"begin" timestamp (3) with time zone NOT NULL,
	"end" timestamp (3) with time zone NOT NULL,
	"partition_key" text DEFAULT '' NOT NULL,
	"calculator_version" integer,
	"metrics" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "place" (
	"org_id" text NOT NULL,
	"key" text NOT NULL,
	"address" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "place_org_id_key_pk" PRIMARY KEY("org_id","key")
);
--> statement-breakpoint
CREATE TABLE "sensor_change" (
	"org_id" text NOT NULL,
	"ident" text NOT NULL,
	"key" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"value" jsonb,
	CONSTRAINT "sensor_change_ident_key_at_pk" PRIMARY KEY("ident","key","at")
);
--> statement-breakpoint
CREATE TABLE "telemetry" (
	"org_id" text NOT NULL,
	"ident" text NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"lat" double precision DEFAULT 0 NOT NULL,
	"lon" double precision DEFAULT 0 NOT NULL,
	"speed_kmh" double precision DEFAULT 0 NOT NULL,
	"heading_deg" integer DEFAULT 0 NOT NULL,
	"altitude_m" double precision DEFAULT 0 NOT NULL,
	"odometer_km" double precision DEFAULT 0 NOT NULL,
	"acc" boolean DEFAULT false NOT NULL,
	"satellites" integer DEFAULT 0 NOT NULL,
	"rssi" integer DEFAULT 0 NOT NULL,
	"valid" boolean DEFAULT true NOT NULL,
	"alarms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"received_at" timestamp (3) with time zone,
	"kind" text,
	CONSTRAINT "telemetry_ident_at_pk" PRIMARY KEY("ident","at")
);
--> statement-breakpoint
CREATE TABLE "trip_comment" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"begin" timestamp (3) with time zone NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text DEFAULT '' NOT NULL,
	"kind" text DEFAULT 'comment' NOT NULL,
	"body" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trip_note" (
	"org_id" text NOT NULL,
	"vehicle_id" text NOT NULL,
	"begin" timestamp (3) with time zone NOT NULL,
	"purpose" text,
	"by_name" text DEFAULT '' NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trip_note_vehicle_id_begin_pk" PRIMARY KEY("vehicle_id","begin")
);
--> statement-breakpoint
CREATE TABLE "unit_group" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "unit_group_member" (
	"org_id" text NOT NULL,
	"group_id" text NOT NULL,
	"unit_id" text NOT NULL,
	CONSTRAINT "unit_group_member_group_id_unit_id_pk" PRIMARY KEY("group_id","unit_id")
);
--> statement-breakpoint
CREATE TABLE "vehicle" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"plate" text DEFAULT '' NOT NULL,
	"vin" text DEFAULT '' NOT NULL,
	"ident" text NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"icon" text DEFAULT 'van' NOT NULL,
	"color" text DEFAULT 'blue' NOT NULL,
	"lat" double precision DEFAULT 0 NOT NULL,
	"lon" double precision DEFAULT 0 NOT NULL,
	"speed_kmh" double precision DEFAULT 0 NOT NULL,
	"heading_deg" integer DEFAULT 0 NOT NULL,
	"odometer_km" double precision DEFAULT 0 NOT NULL,
	"acc" boolean DEFAULT false NOT NULL,
	"last_seen_at" timestamp (3) with time zone,
	"camera_online" boolean DEFAULT false NOT NULL,
	"camera_channels" integer DEFAULT 2 NOT NULL,
	"camera_sd" text DEFAULT 'unknown' NOT NULL,
	"camera_obstructed" boolean DEFAULT false NOT NULL,
	"camera_lost_channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"camera_last_clip_at" timestamp (3) with time zone,
	"channels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_ident_unique" UNIQUE("ident")
);
--> statement-breakpoint
CREATE TABLE "media" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"ident" text NOT NULL,
	"vehicle_id" text,
	"event_id" text,
	"recording_id" text,
	"kind" text NOT NULL,
	"source" text DEFAULT 'event' NOT NULL,
	"channel" integer,
	"started_at" timestamp (3) with time zone NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'ready' NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text DEFAULT '' NOT NULL,
	"file_name" text DEFAULT '' NOT NULL,
	"expires_at" timestamp (3) with time zone,
	"held_until" timestamp (3) with time zone,
	"held_reason" text,
	"held_by_name" text,
	"held_at" timestamp (3) with time zone,
	"title" text,
	"story_key" text DEFAULT '' NOT NULL,
	CONSTRAINT "media_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "recording" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text,
	"ident" text NOT NULL,
	"started_at" timestamp (3) with time zone NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"event_id" text,
	"discarded" boolean DEFAULT false NOT NULL,
	"by" text
);
--> statement-breakpoint
CREATE TABLE "sd_request" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"vehicle_id" text NOT NULL,
	"channels" jsonb NOT NULL,
	"from" timestamp (3) with time zone NOT NULL,
	"to" timestamp (3) with time zone NOT NULL,
	"mode" text DEFAULT 'now' NOT NULL,
	"quality" text DEFAULT 'sd' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"progress" double precision DEFAULT 0 NOT NULL,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"media_ids" jsonb NOT NULL,
	"error" text,
	"asked_by_name" text DEFAULT '' NOT NULL,
	"event_id" text,
	"asked_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "share_link" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"media_id" text NOT NULL,
	"media_ids" jsonb,
	"with_map" boolean DEFAULT false NOT NULL,
	"with_sensors" boolean DEFAULT false NOT NULL,
	"password_hash" text NOT NULL,
	"created_by_id" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"opens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "share_link_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "story_comment" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"story_id" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text DEFAULT '' NOT NULL,
	"body" text NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"actor_id" text,
	"actor_name" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"target" text DEFAULT '' NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "batch_queue" (
	"org_id" text NOT NULL,
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "batch_queue_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"batch" jsonb NOT NULL,
	"units" text[] DEFAULT '{}' NOT NULL,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"tries" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp (3) with time zone,
	"failed_at" timestamp (3) with time zone,
	"error" text,
	"owed" jsonb
);
--> statement-breakpoint
CREATE TABLE "calc_state" (
	"org_id" text NOT NULL,
	"device_key" text NOT NULL,
	"name" text NOT NULL,
	"state" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone,
	CONSTRAINT "calc_state_device_key_name_pk" PRIMARY KEY("device_key","name")
);
--> statement-breakpoint
CREATE TABLE "data_usage" (
	"org_id" text NOT NULL,
	"ident" text NOT NULL,
	"day" text NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_usage_ident_day_pk" PRIMARY KEY("ident","day")
);
--> statement-breakpoint
CREATE TABLE "layout" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"tiles" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"org_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "setting_org_id_key_pk" PRIMARY KEY("org_id","key")
);
--> statement-breakpoint
CREATE TABLE "tool_call" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"tool" text NOT NULL,
	"shape" text NOT NULL,
	"answer" jsonb NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"visibility" text DEFAULT 'install' NOT NULL,
	"definition" jsonb NOT NULL,
	"created_by" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dashboard_share" (
	"org_id" text NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"dashboard_id" text NOT NULL,
	"password_hash" text NOT NULL,
	"mode" text DEFAULT 'live' NOT NULL,
	"taken" jsonb,
	"over" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"created_by_id" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"opens" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "dashboard_share_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "saved_report" (
	"org_id" text NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"query" jsonb NOT NULL,
	"created_by" text,
	"created_by_name" text DEFAULT '' NOT NULL,
	"last_run_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "saved_report_org_id_id_pk" PRIMARY KEY("org_id","id")
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_key" ADD CONSTRAINT "api_key_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invite" ADD CONSTRAINT "invite_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset" ADD CONSTRAINT "password_reset_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset" ADD CONSTRAINT "password_reset_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_assignee_id_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comment" ADD CONSTRAINT "event_comment_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_comment" ADD CONSTRAINT "event_comment_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interval" ADD CONSTRAINT "interval_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interval" ADD CONSTRAINT "interval_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "place" ADD CONSTRAINT "place_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensor_change" ADD CONSTRAINT "sensor_change_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "telemetry" ADD CONSTRAINT "telemetry_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_comment" ADD CONSTRAINT "trip_comment_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_comment" ADD CONSTRAINT "trip_comment_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_note" ADD CONSTRAINT "trip_note_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_note" ADD CONSTRAINT "trip_note_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_group" ADD CONSTRAINT "unit_group_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_group_member" ADD CONSTRAINT "unit_group_member_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_group_member" ADD CONSTRAINT "unit_group_member_group_id_unit_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."unit_group"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_group_member" ADD CONSTRAINT "unit_group_member_unit_id_vehicle_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_recording_id_recording_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recording"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recording" ADD CONSTRAINT "recording_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recording" ADD CONSTRAINT "recording_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recording" ADD CONSTRAINT "recording_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sd_request" ADD CONSTRAINT "sd_request_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sd_request" ADD CONSTRAINT "sd_request_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sd_request" ADD CONSTRAINT "sd_request_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_comment" ADD CONSTRAINT "story_comment_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit" ADD CONSTRAINT "audit_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_queue" ADD CONSTRAINT "batch_queue_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calc_state" ADD CONSTRAINT "calc_state_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_usage" ADD CONSTRAINT "data_usage_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "layout" ADD CONSTRAINT "layout_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "layout" ADD CONSTRAINT "layout_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setting" ADD CONSTRAINT "setting_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tool_call" ADD CONSTRAINT "tool_call_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard" ADD CONSTRAINT "dashboard_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_share" ADD CONSTRAINT "dashboard_share_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dashboard_share" ADD CONSTRAINT "dashboard_share_dashboard_id_dashboard_id_fk" FOREIGN KEY ("dashboard_id") REFERENCES "public"."dashboard"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_report" ADD CONSTRAINT "saved_report_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_subscription_user" ON "push_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_expiry" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "session_user" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "event_occurred" ON "event" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "event_vehicle_occurred" ON "event" USING btree ("vehicle_id","occurred_at");--> statement-breakpoint
CREATE INDEX "event_review" ON "event" USING btree ("review_status","occurred_at");--> statement-breakpoint
CREATE INDEX "event_review_vehicle" ON "event" USING btree ("review_status","vehicle_id");--> statement-breakpoint
CREATE INDEX "event_alarm_no" ON "event" USING btree ("alarm_no");--> statement-breakpoint
CREATE INDEX "event_ingested" ON "event" USING btree ("ingested_at");--> statement-breakpoint
CREATE INDEX "event_assignee" ON "event" USING btree ("assignee_id","review_status","occurred_at");--> statement-breakpoint
CREATE INDEX "event_comment_event" ON "event_comment" USING btree ("event_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "interval_once" ON "interval" USING btree ("vehicle_id","type","partition_key","begin");--> statement-breakpoint
CREATE INDEX "interval_vehicle_begin" ON "interval" USING btree ("vehicle_id","begin");--> statement-breakpoint
CREATE INDEX "interval_vehicle_span" ON "interval" USING btree ("vehicle_id","type","begin","end");--> statement-breakpoint
CREATE INDEX "telemetry_at" ON "telemetry" USING btree ("at");--> statement-breakpoint
CREATE INDEX "trip_comment_trip" ON "trip_comment" USING btree ("vehicle_id","begin","at");--> statement-breakpoint
CREATE INDEX "unit_group_member_unit" ON "unit_group_member" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "media_event" ON "media" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "media_recording" ON "media" USING btree ("recording_id");--> statement-breakpoint
CREATE INDEX "media_vehicle_started" ON "media" USING btree ("vehicle_id","started_at");--> statement-breakpoint
CREATE INDEX "media_expiry" ON "media" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "media_held" ON "media" USING btree ("held_until");--> statement-breakpoint
CREATE INDEX "media_story" ON "media" USING btree ("story_key","started_at","id");--> statement-breakpoint
CREATE INDEX "recording_ident_started" ON "recording" USING btree ("ident","started_at");--> statement-breakpoint
CREATE INDEX "sd_request_queue" ON "sd_request" USING btree ("status","asked_at");--> statement-breakpoint
CREATE INDEX "sd_request_vehicle" ON "sd_request" USING btree ("vehicle_id","asked_at");--> statement-breakpoint
CREATE INDEX "share_link_media" ON "share_link" USING btree ("media_id");--> statement-breakpoint
CREATE INDEX "story_comment_story" ON "story_comment" USING btree ("story_id","at");--> statement-breakpoint
CREATE INDEX "audit_at" ON "audit" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_action" ON "audit" USING btree ("action","at");--> statement-breakpoint
CREATE INDEX "batch_queue_failed" ON "batch_queue" USING btree ("failed_at");--> statement-breakpoint
CREATE INDEX "layout_user" ON "layout" USING btree ("user_id","name");--> statement-breakpoint
CREATE INDEX "tool_call_at" ON "tool_call" USING btree ("at");--> statement-breakpoint
CREATE INDEX "dashboard_name" ON "dashboard" USING btree ("name");--> statement-breakpoint
CREATE INDEX "dashboard_share_dashboard" ON "dashboard_share" USING btree ("dashboard_id");--> statement-breakpoint
CREATE INDEX "saved_report_name" ON "saved_report" USING btree ("name");--> statement-breakpoint
-- The one organisation an install serves; every org_id column defaults to it.
INSERT INTO "organization" ("id", "name") VALUES ('fleetsight-core', 'FleetSight') ON CONFLICT DO NOTHING;

--> statement-breakpoint
-- The three questions the console used to ask by name, kept as starter templates anybody may edit,
-- copy or delete. Once per database, and never over a row that is already there.
INSERT INTO "saved_report" ("org_id", "id", "name", "query", "created_by_name", "created_at") VALUES ('fleetsight-core', 'trips', 'Trips', '{"source":"trips","filter":[{"field":"kind","op":"=","value":"trip"}],"columns":["unit","began","ended","distanceKm","durationMin","idleMin","maxSpeedKmh","events"],"sort":[{"by":"unit"},{"by":"began"}],"totals":true}', 'FleetSight', now() + interval '2 milliseconds') ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "saved_report" ("org_id", "id", "name", "query", "created_by_name", "created_at") VALUES ('fleetsight-core', 'utilization', 'Utilisation', '{"source":"trips","groupBy":[{"field":"unitId"}],"metrics":[{"field":"day","agg":"countDistinct","as":"days","label":"Days used","where":[{"field":"kind","op":"=","value":"trip"}],"align":"right"},{"field":"began","agg":"count","as":"trips","label":"Trips","where":[{"field":"kind","op":"=","value":"trip"}],"align":"right"},{"field":"distanceKm","agg":"sum","where":[{"field":"kind","op":"=","value":"trip"}]},{"field":"durationMin","agg":"sum","as":"drivingMin","label":"Driving","where":[{"field":"kind","op":"=","value":"trip"}]},{"field":"durationMin","agg":"sum","as":"idleMin","label":"Idling","where":[{"field":"kind","op":"=","value":"idle"}]},{"field":"began","agg":"min","as":"firstMove","label":"First move","where":[{"field":"kind","op":"=","value":"trip"}]},{"field":"ended","agg":"max","as":"lastMove","label":"Last move","where":[{"field":"kind","op":"=","value":"trip"}]}],"columns":["unit","days","trips","distanceKm","drivingMin","idleMin","idleShare","firstMove","lastMove"],"dense":true,"totals":true}', 'FleetSight', now() + interval '1 milliseconds') ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "saved_report" ("org_id", "id", "name", "query", "created_by_name", "created_at") VALUES ('fleetsight-core', 'camera_health', 'Camera health', '{"source":"health","groupBy":[{"field":"unitId"}],"metrics":[{"field":"onlineHours","agg":"sum"},{"field":"windowHours","agg":"sum"},{"field":"clips","agg":"sum"},{"field":"events","agg":"sum"},{"field":"dataBytes","agg":"sum"}],"columns":["unit","onlineShare","quietHours","clips","events","sd","obstructed","dataBytes","lastSeen"],"dense":true,"totals":true}', 'FleetSight', now() + interval '0 milliseconds') ON CONFLICT DO NOTHING;

--> statement-breakpoint
-- The role every query runs as unless it looks across organisations, and the policy that holds it
-- to the organisation the connection is set to. The login role owns the tables, so it is not held:
-- it runs the migrations and the lookups that find out whose a row is. A table added later with an
-- org_id needs the same two statements; db/rls.test.ts fails until it has them. The policy asks
-- app.org_visible rather than comparing in place, so an edition can widen what a caller sees by
-- replacing that one function, without a policy of its own on these tables.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fs_app') THEN
    CREATE ROLE fs_app NOLOGIN;
  END IF;
END $$;
--> statement-breakpoint
GRANT fs_app TO CURRENT_USER;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO fs_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fs_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fs_app;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON organization FROM fs_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fs_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO fs_app;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
GRANT USAGE ON SCHEMA app TO fs_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.org_visible(o text) RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT o = current_setting('app.org', true) $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'org_id'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY org ON %I USING (app.org_visible(org_id)) '
      'WITH CHECK (app.org_visible(org_id))',
      t
    );
  END LOOP;
END $$;
