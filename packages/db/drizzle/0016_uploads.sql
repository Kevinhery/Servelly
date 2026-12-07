CREATE TABLE `cloud_upload` (
	`z_report_id` text PRIMARY KEY NOT NULL,
	`z_number` integer NOT NULL,
	`z_hash` text NOT NULL,
	`business_date` text NOT NULL,
	`upto_seq` integer NOT NULL,
	`status` text NOT NULL,
	`ack_hash` text,
	`acked_at` text,
	`last_error` text,
	`last_attempt_at` text,
	`last_failure_audit_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `establishment` ADD `upload_reminder_hours` integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE `business_day` ADD `emergency_reason` text;--> statement-breakpoint
ALTER TABLE `cloud_credential` ADD `cloud_station_id` text;--> statement-breakpoint
ALTER TABLE `cloud_credential` ADD `uploaded_seq` integer DEFAULT 0 NOT NULL;