CREATE TABLE `credit_note` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`ticket_id` text NOT NULL,
	`reason` text NOT NULL,
	`amount_cdf` integer NOT NULL,
	`amount_usd` integer NOT NULL,
	`refund_method` text NOT NULL,
	`rate_scaled` integer NOT NULL,
	`user_id` text NOT NULL,
	`approved_by` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `credit_note_series_seq_unique` ON `credit_note` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `credit_note_ticket_idx` ON `credit_note` (`ticket_id`);--> statement-breakpoint
CREATE TABLE `credit_note_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`credit_note_id` text NOT NULL,
	`order_line_id` text NOT NULL,
	`quantity` integer NOT NULL,
	FOREIGN KEY (`credit_note_id`) REFERENCES `credit_note`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`order_line_id`) REFERENCES `order_line`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `credit_note_line_note_idx` ON `credit_note_line` (`credit_note_id`);--> statement-breakpoint
CREATE TABLE `customer` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`phone` text,
	`credit_limit_cdf` integer DEFAULT 0 NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE TABLE `customer_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`customer_id` text NOT NULL,
	`kind` text NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`ticket_id` text,
	`payment_id` text,
	`credit_note_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customer`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`) REFERENCES `payment`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`credit_note_id`) REFERENCES `credit_note`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `customer_ledger_customer_idx` ON `customer_ledger` (`customer_id`);--> statement-breakpoint
CREATE TABLE `payment` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`ticket_id` text NOT NULL,
	`method` text NOT NULL,
	`operator` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`rate_scaled` integer NOT NULL,
	`reference` text,
	`change_cdf` integer DEFAULT 0 NOT NULL,
	`change_usd` integer DEFAULT 0 NOT NULL,
	`voucher_excess` integer DEFAULT 0 NOT NULL,
	`customer_id` text,
	`credit_note_id` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customer`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`credit_note_id`) REFERENCES `credit_note`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `payment_ticket_idx` ON `payment` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `payment_created_idx` ON `payment` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_mobile_money_ref_unique` ON `payment` (`operator`,`reference`) WHERE method = 'mobile_money' AND amount > 0 AND deleted_at IS NULL;