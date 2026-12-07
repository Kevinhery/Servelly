ALTER TABLE `establishment` ADD `hotel_check_in` text DEFAULT '14:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `hotel_check_out` text DEFAULT '12:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `booking` ADD `kind` text DEFAULT 'night' NOT NULL;--> statement-breakpoint
ALTER TABLE `booking` ADD `start_time` text;--> statement-breakpoint
ALTER TABLE `booking` ADD `end_time` text;--> statement-breakpoint
ALTER TABLE `negotiated_rate` ADD `passage_price` integer;--> statement-breakpoint
ALTER TABLE `room_type` ADD `passage_hours` integer;--> statement-breakpoint
ALTER TABLE `room_type` ADD `passage_price` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `room_type` ADD `passage_extra_hour` integer DEFAULT 0 NOT NULL;