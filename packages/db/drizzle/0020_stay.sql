CREATE TABLE `booking` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`seq` integer NOT NULL,
	`guest_id` text NOT NULL,
	`room_type_id` text NOT NULL,
	`room_id` text,
	`arrival` text NOT NULL,
	`departure` text NOT NULL,
	`adults` integer DEFAULT 1 NOT NULL,
	`children` integer DEFAULT 0 NOT NULL,
	`source` text DEFAULT 'direct' NOT NULL,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`note` text,
	`cancel_reason` text,
	`cancelled_at` text,
	`cancelled_by` text,
	`created_by` text,
	FOREIGN KEY (`guest_id`) REFERENCES `hotel_guest`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`room_type_id`) REFERENCES `room_type`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`room_id`) REFERENCES `room`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cancelled_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_seq_unique` ON `booking` (`seq`);--> statement-breakpoint
CREATE INDEX `booking_room_idx` ON `booking` (`room_id`,`arrival`);--> statement-breakpoint
CREATE INDEX `booking_dates_idx` ON `booking` (`arrival`,`departure`);--> statement-breakpoint
CREATE INDEX `booking_guest_idx` ON `booking` (`guest_id`);--> statement-breakpoint
CREATE TABLE `hotel_guest` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`phone` text,
	`email` text,
	`nationality` text,
	`company` text,
	`id_type` text,
	`id_number` text,
	`customer_id` text,
	`note` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customer`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `hotel_guest_name_idx` ON `hotel_guest` (`name`);--> statement-breakpoint
CREATE TABLE `room` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`room_type_id` text NOT NULL,
	`floor` text,
	`capacity` integer DEFAULT 2 NOT NULL,
	`amenities` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'free' NOT NULL,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`room_type_id`) REFERENCES `room_type`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `room_number_unique` ON `room` (`number`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `room_type_idx` ON `room` (`room_type_id`);--> statement-breakpoint
CREATE TABLE `room_type` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`capacity` integer DEFAULT 2 NOT NULL,
	`color` text,
	`sort_order` integer DEFAULT 0 NOT NULL
);
