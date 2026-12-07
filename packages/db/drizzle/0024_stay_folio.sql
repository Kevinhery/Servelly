CREATE TABLE `stay_folio_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`booking_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_price` integer NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`date` text,
	`ticket_id` text,
	`credit_note_id` text,
	`corrects_id` text,
	`reason` text,
	`user_id` text NOT NULL,
	`approved_by` text,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stay_folio_line_booking_idx` ON `stay_folio_line` (`booking_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `stay_folio_line_night_unique` ON `stay_folio_line` (`booking_id`,`date`) WHERE kind = 'night' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `stay_payment` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`booking_id` text NOT NULL,
	`method` text NOT NULL,
	`operator` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`rate_scaled` integer NOT NULL,
	`change_cdf` integer DEFAULT 0 NOT NULL,
	`change_usd` integer DEFAULT 0 NOT NULL,
	`reference` text,
	`payer_name` text,
	`customer_id` text,
	`cash_session_id` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customer`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_session_id`) REFERENCES `cash_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stay_payment_series_seq_unique` ON `stay_payment` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `stay_payment_booking_idx` ON `stay_payment` (`booking_id`);--> statement-breakpoint
CREATE INDEX `stay_payment_session_idx` ON `stay_payment` (`cash_session_id`);--> statement-breakpoint
ALTER TABLE `establishment` ADD `room_charge_limit` integer DEFAULT 10000 NOT NULL;--> statement-breakpoint
ALTER TABLE `payment` ADD `booking_id` text;--> statement-breakpoint
CREATE TRIGGER stay_folio_line_no_update BEFORE UPDATE ON stay_folio_line
BEGIN
  SELECT RAISE(ABORT, 'stay_folio_line est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER stay_folio_line_no_delete BEFORE DELETE ON stay_folio_line
BEGIN
  SELECT RAISE(ABORT, 'stay_folio_line est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER stay_payment_no_update BEFORE UPDATE ON stay_payment
BEGIN
  SELECT RAISE(ABORT, 'stay_payment est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER stay_payment_no_delete BEFORE DELETE ON stay_payment
BEGIN
  SELECT RAISE(ABORT, 'stay_payment est en ajout seul : suppression interdite');
END;
