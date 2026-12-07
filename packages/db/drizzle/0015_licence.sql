CREATE TABLE `activation` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`cloud_establishment_id` text NOT NULL,
	`establishment_name` text NOT NULL,
	`account_email` text NOT NULL,
	`activated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cloud_credential` (
	`key` text PRIMARY KEY NOT NULL,
	`station_token` text NOT NULL,
	`cloud_url` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `licence_coupon` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`coupon_id` text NOT NULL,
	`code` text NOT NULL,
	`modules` text NOT NULL,
	`expires_on` text NOT NULL,
	`verified_online_at` text,
	`rejected_reason` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `licence_coupon_coupon_unique` ON `licence_coupon` (`coupon_id`);