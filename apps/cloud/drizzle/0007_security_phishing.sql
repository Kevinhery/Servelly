CREATE TABLE "security_report" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone,
	"handled_by" uuid
);
--> statement-breakpoint
ALTER TABLE "account" ADD COLUMN "anti_phishing_phrase" text;--> statement-breakpoint
ALTER TABLE "security_report" ADD CONSTRAINT "security_report_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_report" ADD CONSTRAINT "security_report_handled_by_admin_user_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."admin_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_report_account_idx" ON "security_report" USING btree ("account_id");