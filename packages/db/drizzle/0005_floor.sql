CREATE TABLE `dining_table` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`zone_id` text NOT NULL,
	`name` text NOT NULL,
	`x` integer DEFAULT 0 NOT NULL,
	`y` integer DEFAULT 0 NOT NULL,
	`width` integer DEFAULT 100 NOT NULL,
	`height` integer DEFAULT 100 NOT NULL,
	`shape` text DEFAULT 'square' NOT NULL,
	`capacity` integer DEFAULT 4 NOT NULL,
	`qr_token` text NOT NULL,
	FOREIGN KEY (`zone_id`) REFERENCES `zone`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dining_table_zone_idx` ON `dining_table` (`zone_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `dining_table_name_unique` ON `dining_table` (`name`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `dining_table_qr_unique` ON `dining_table` (`qr_token`);