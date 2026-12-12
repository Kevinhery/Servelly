CREATE TABLE "expiry_reminder" (
	"establishment_id" uuid NOT NULL,
	"expires_on" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "expiry_reminder" ADD CONSTRAINT "expiry_reminder_establishment_id_establishment_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "expiry_reminder_idx" ON "expiry_reminder" USING btree ("establishment_id","expires_on");