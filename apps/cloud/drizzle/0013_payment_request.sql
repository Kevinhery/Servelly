CREATE TABLE "payment_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"establishment_id" uuid NOT NULL,
	"modules" text NOT NULL,
	"months" integer NOT NULL,
	"expected_ttc_cents" integer NOT NULL,
	"yearly" boolean DEFAULT false NOT NULL,
	"network" text NOT NULL,
	"payer_phone" text NOT NULL,
	"amount" integer NOT NULL,
	"currency" text NOT NULL,
	"operator_ref" text NOT NULL,
	"note" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"coupon_id" text,
	"reminded_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "payment_request" ADD CONSTRAINT "payment_request_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request" ADD CONSTRAINT "payment_request_establishment_id_establishment_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request" ADD CONSTRAINT "payment_request_decided_by_admin_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."admin_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request" ADD CONSTRAINT "payment_request_coupon_id_coupon_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupon"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_request_status_idx" ON "payment_request" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "payment_request_account_idx" ON "payment_request" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "payment_request_ref_idx" ON "payment_request" USING btree ("operator_ref");