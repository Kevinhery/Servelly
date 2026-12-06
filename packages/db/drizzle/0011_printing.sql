CREATE TABLE `print_job` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`kind` text NOT NULL,
	`target` text NOT NULL,
	`payload` text NOT NULL,
	`preview` text NOT NULL,
	`ref_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`next_attempt_at` text NOT NULL,
	`printed_at` text
);
--> statement-breakpoint
CREATE INDEX `print_job_status_idx` ON `print_job` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `print_job_ref_idx` ON `print_job` (`ref_id`);--> statement-breakpoint
ALTER TABLE `establishment` ADD `receipt_header` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `receipt_footer` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `paper_width` integer DEFAULT 80 NOT NULL;--> statement-breakpoint
ALTER TABLE `station` ADD `receipt_printer` text;