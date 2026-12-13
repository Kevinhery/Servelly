CREATE TABLE `time_punch` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`at` text NOT NULL,
	`method` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `time_punch_user_at` ON `time_punch` (`user_id`,`at`);--> statement-breakpoint
CREATE INDEX `time_punch_at` ON `time_punch` (`at`);