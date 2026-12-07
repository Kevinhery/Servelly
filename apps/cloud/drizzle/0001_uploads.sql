CREATE TABLE "uploaded_change" (
	"establishment_id" uuid NOT NULL,
	"change_id" text NOT NULL,
	"station_activation_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"table_name" text NOT NULL,
	"row_id" text NOT NULL,
	"op" text NOT NULL,
	"row_json" text NOT NULL,
	"hlc" text NOT NULL,
	"origin_station_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "z_receipt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"establishment_id" uuid NOT NULL,
	"z_number" integer NOT NULL,
	"z_id" text NOT NULL,
	"z_hash" text NOT NULL,
	"business_date" text NOT NULL,
	"upto_seq" bigint NOT NULL,
	"station_activation_id" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "station_activation" ADD COLUMN "signing_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "uploaded_change" ADD CONSTRAINT "uploaded_change_establishment_id_establishment_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "uploaded_change" ADD CONSTRAINT "uploaded_change_station_activation_id_station_activation_id_fk" FOREIGN KEY ("station_activation_id") REFERENCES "public"."station_activation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "z_receipt" ADD CONSTRAINT "z_receipt_establishment_id_establishment_id_fk" FOREIGN KEY ("establishment_id") REFERENCES "public"."establishment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "z_receipt" ADD CONSTRAINT "z_receipt_station_activation_id_station_activation_id_fk" FOREIGN KEY ("station_activation_id") REFERENCES "public"."station_activation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uploaded_change_unique" ON "uploaded_change" USING btree ("establishment_id","change_id");--> statement-breakpoint
CREATE INDEX "uploaded_change_row_idx" ON "uploaded_change" USING btree ("establishment_id","table_name","row_id");--> statement-breakpoint
CREATE UNIQUE INDEX "z_receipt_unique" ON "z_receipt" USING btree ("establishment_id","z_number");