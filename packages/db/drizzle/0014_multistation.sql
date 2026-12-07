CREATE TABLE `station_config` (
	`key` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`station_id` text NOT NULL,
	`principal_url` text,
	`token` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_conflict` (
	`change_id` text PRIMARY KEY NOT NULL,
	`table_name` text NOT NULL,
	`row_id` text NOT NULL,
	`station_id` text NOT NULL,
	`row_json` text NOT NULL,
	`error` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_inbox` (
	`change_id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`received_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_peer` (
	`station_id` text PRIMARY KEY NOT NULL,
	`last_received_seq` integer DEFAULT 0 NOT NULL,
	`last_pulled_seq` integer DEFAULT 0 NOT NULL,
	`pending` integer DEFAULT 0 NOT NULL,
	`last_seen_at` text NOT NULL
);
--> statement-breakpoint
DROP INDEX `ticket_open_table_unique`;--> statement-breakpoint
CREATE INDEX `ticket_open_table_idx` ON `ticket` (`table_id`) WHERE table_id IS NOT NULL AND status IN ('open', 'bill_requested') AND deleted_at IS NULL;--> statement-breakpoint
DROP INDEX `payment_mobile_money_ref_unique`;--> statement-breakpoint
CREATE INDEX `payment_mobile_money_ref_idx` ON `payment` (`operator`,`reference`) WHERE method = 'mobile_money' AND amount > 0 AND deleted_at IS NULL;--> statement-breakpoint
DROP INDEX `cash_session_one_open_per_user`;--> statement-breakpoint
CREATE UNIQUE INDEX `cash_session_one_open_per_user` ON `cash_session` (`user_id`,`station_id`) WHERE status = 'open' AND deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE `device` ADD `peer_station_id` text;