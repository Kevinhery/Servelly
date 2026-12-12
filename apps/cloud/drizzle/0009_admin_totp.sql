ALTER TABLE "admin_session" ADD COLUMN "setup_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_user" ADD COLUMN "totp_secret" text;--> statement-breakpoint
ALTER TABLE "admin_user" ADD COLUMN "totp_enabled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_user" ADD COLUMN "totp_last_step" bigint;--> statement-breakpoint
ALTER TABLE "admin_user" ADD COLUMN "recovery_codes_json" text DEFAULT '[]' NOT NULL;