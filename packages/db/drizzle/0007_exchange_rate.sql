CREATE TABLE `exchange_rate` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`rate_scaled` integer NOT NULL,
	`valid_from` text NOT NULL,
	`entered_by` text NOT NULL,
	FOREIGN KEY (`entered_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `exchange_rate_valid_from_idx` ON `exchange_rate` (`valid_from`);