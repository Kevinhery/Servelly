CREATE TABLE `auth_session` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` text NOT NULL,
	`last_activity_at` text NOT NULL,
	`ended_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_session_token_hash_unique` ON `auth_session` (`token_hash`);--> statement-breakpoint
CREATE INDEX `auth_session_user_idx` ON `auth_session` (`user_id`);--> statement-breakpoint
CREATE TABLE `user_permission` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`user_id` text NOT NULL,
	`permission_key` text NOT NULL,
	`granted` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_permission_unique` ON `user_permission` (`user_id`,`permission_key`) WHERE deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `auto_lock_seconds` integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `pin_lockout_seconds` integer DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE `user` ADD `failed_pin_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user` ADD `locked_until` text;