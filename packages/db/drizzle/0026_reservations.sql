CREATE TABLE `reservation` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`date` text NOT NULL,
	`service` text NOT NULL,
	`time` text NOT NULL,
	`covers` integer NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`note` text,
	`table_id` text,
	`status` text DEFAULT 'booked' NOT NULL,
	`ticket_id` text,
	`user_id` text,
	FOREIGN KEY (`table_id`) REFERENCES `dining_table`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `reservation_date_idx` ON `reservation` (`date`);