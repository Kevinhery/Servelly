CREATE TABLE `booking_night` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`booking_id` text NOT NULL,
	`date` text NOT NULL,
	`currency` text NOT NULL,
	`price` integer NOT NULL,
	`source` text NOT NULL,
	`reason` text,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `booking_night_unique` ON `booking_night` (`booking_id`,`date`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `negotiated_rate` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`guest_id` text,
	`company` text,
	`room_type_id` text NOT NULL,
	`price` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`guest_id`) REFERENCES `hotel_guest`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`room_type_id`) REFERENCES `room_type`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `negotiated_rate_type_idx` ON `negotiated_rate` (`room_type_id`);--> statement-breakpoint
CREATE TABLE `room_rate_season` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`room_type_id` text NOT NULL,
	`name` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`price` integer NOT NULL,
	FOREIGN KEY (`room_type_id`) REFERENCES `room_type`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `room_rate_season_type_idx` ON `room_rate_season` (`room_type_id`);--> statement-breakpoint
CREATE TABLE `room_rate_weekday` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`room_type_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`price` integer NOT NULL,
	FOREIGN KEY (`room_type_id`) REFERENCES `room_type`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `room_rate_weekday_unique` ON `room_rate_weekday` (`room_type_id`,`weekday`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `stay_deposit` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`booking_id` text NOT NULL,
	`kind` text NOT NULL,
	`method` text,
	`operator` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`rate_scaled` integer NOT NULL,
	`booking_currency` text NOT NULL,
	`credit_amount` integer NOT NULL,
	`reference` text,
	`reason` text,
	`cash_session_id` text,
	`cash_outflow_id` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_session_id`) REFERENCES `cash_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_outflow_id`) REFERENCES `cash_outflow`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stay_deposit_series_seq_unique` ON `stay_deposit` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `stay_deposit_booking_idx` ON `stay_deposit` (`booking_id`);--> statement-breakpoint
CREATE INDEX `stay_deposit_session_idx` ON `stay_deposit` (`cash_session_id`);--> statement-breakpoint
ALTER TABLE `booking` ADD `currency` text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE `room_type` ADD `currency` text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE `room_type` ADD `base_price` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TRIGGER stay_deposit_no_update BEFORE UPDATE ON stay_deposit
BEGIN
  SELECT RAISE(ABORT, 'stay_deposit est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER stay_deposit_no_delete BEFORE DELETE ON stay_deposit
BEGIN
  SELECT RAISE(ABORT, 'stay_deposit est en ajout seul : suppression interdite');
END;
