CREATE TABLE `business_day` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`opened_at` text NOT NULL,
	`opened_by` text NOT NULL,
	`closed_at` text,
	`closed_by` text,
	FOREIGN KEY (`opened_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `business_day_number_unique` ON `business_day` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `business_day_one_open` ON `business_day` (`status`) WHERE status = 'open' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `cash_close` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`cash_session_id` text NOT NULL,
	`counts_json` text NOT NULL,
	`counted_cdf` integer NOT NULL,
	`counted_usd` integer NOT NULL,
	`declared_json` text NOT NULL,
	`summary_json` text NOT NULL,
	`differences_json` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`cash_session_id`) REFERENCES `cash_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cash_close_session_unique` ON `cash_close` (`cash_session_id`);--> statement-breakpoint
CREATE TABLE `cash_outflow` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`cash_session_id` text NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`reason` text NOT NULL,
	`voucher_ref` text NOT NULL,
	`user_id` text NOT NULL,
	`approved_by` text,
	FOREIGN KEY (`cash_session_id`) REFERENCES `cash_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cash_outflow_session_idx` ON `cash_outflow` (`cash_session_id`);--> statement-breakpoint
CREATE TABLE `cash_session` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`business_day_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text NOT NULL,
	`opened_at` text NOT NULL,
	`float_cdf` integer NOT NULL,
	`float_usd` integer NOT NULL,
	`closed_at` text,
	FOREIGN KEY (`business_day_id`) REFERENCES `business_day`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cash_session_day_idx` ON `cash_session` (`business_day_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cash_session_one_open_per_user` ON `cash_session` (`user_id`) WHERE status = 'open' AND deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `z_report` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` integer NOT NULL,
	`business_day_id` text NOT NULL,
	`content_json` text NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`business_day_id`) REFERENCES `business_day`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `z_report_number_unique` ON `z_report` (`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `z_report_day_unique` ON `z_report` (`business_day_id`);--> statement-breakpoint
ALTER TABLE `payment` ADD `cash_session_id` text REFERENCES cash_session(id);--> statement-breakpoint
CREATE INDEX `payment_cash_session_idx` ON `payment` (`cash_session_id`);--> statement-breakpoint
-- F11.4 : un rapport Z n'est jamais modifié ni supprimé (NF2.2)
CREATE TRIGGER z_report_no_update BEFORE UPDATE ON z_report
BEGIN
  SELECT RAISE(ABORT, 'z_report est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER z_report_no_delete BEFORE DELETE ON z_report
BEGIN
  SELECT RAISE(ABORT, 'z_report est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
-- Comptage de clôture et sorties de caisse : en ajout seul
CREATE TRIGGER cash_close_no_update BEFORE UPDATE ON cash_close
BEGIN
  SELECT RAISE(ABORT, 'cash_close est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER cash_close_no_delete BEFORE DELETE ON cash_close
BEGIN
  SELECT RAISE(ABORT, 'cash_close est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER cash_outflow_no_update BEFORE UPDATE ON cash_outflow
BEGIN
  SELECT RAISE(ABORT, 'cash_outflow est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER cash_outflow_no_delete BEFORE DELETE ON cash_outflow
BEGIN
  SELECT RAISE(ABORT, 'cash_outflow est en ajout seul : suppression interdite');
END;
