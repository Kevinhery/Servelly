ALTER TABLE `booking` ADD `checked_in_at` text;--> statement-breakpoint
ALTER TABLE `booking` ADD `checked_in_by` text REFERENCES user(id);--> statement-breakpoint
ALTER TABLE `booking` ADD `checked_out_at` text;--> statement-breakpoint
ALTER TABLE `booking` ADD `checked_out_by` text REFERENCES user(id);