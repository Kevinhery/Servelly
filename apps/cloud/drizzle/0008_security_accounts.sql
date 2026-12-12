CREATE TABLE "account_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "login_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid,
	"email" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"ip" text,
	"user_agent" text,
	"ok" boolean NOT NULL,
	"method" text NOT NULL,
	"reason" text
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "email_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "owner_session" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "owner_session" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "account_token" ADD CONSTRAINT "account_token_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login_event" ADD CONSTRAINT "login_event_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_token_account_idx" ON "account_token" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "login_event_account_idx" ON "login_event" USING btree ("account_id","at");--> statement-breakpoint
CREATE INDEX "login_event_at_idx" ON "login_event" USING btree ("at");--> statement-breakpoint
-- Comptes créés avant la vérification : adresse considérée comme confirmée
UPDATE "account" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;