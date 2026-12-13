CREATE TABLE "update_download" (
	"release_id" uuid NOT NULL,
	"station_activation_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "update_release" (
	"id" uuid PRIMARY KEY NOT NULL,
	"version" text NOT NULL,
	"size" bigint NOT NULL,
	"sha256" text NOT NULL,
	"notes" text,
	"published_at" timestamp with time zone NOT NULL,
	"published_by" uuid NOT NULL,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "update_release_version_unique" UNIQUE("version")
);
--> statement-breakpoint
ALTER TABLE "update_download" ADD CONSTRAINT "update_download_release_id_update_release_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."update_release"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "update_download" ADD CONSTRAINT "update_download_station_activation_id_station_activation_id_fk" FOREIGN KEY ("station_activation_id") REFERENCES "public"."station_activation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "update_release" ADD CONSTRAINT "update_release_published_by_admin_user_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."admin_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "update_download_unique" ON "update_download" USING btree ("release_id","station_activation_id");