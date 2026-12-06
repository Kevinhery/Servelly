CREATE TABLE `discount` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`ticket_id` text NOT NULL,
	`line_id` text,
	`kind` text NOT NULL,
	`rate_bp` integer,
	`amount` integer,
	`currency` text,
	`reason` text NOT NULL,
	`granted_by` text NOT NULL,
	`cancels_discount_id` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`line_id`) REFERENCES `order_line`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`granted_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `discount_ticket_idx` ON `discount` (`ticket_id`);--> statement-breakpoint
CREATE TABLE `order_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`ticket_id` text NOT NULL,
	`product_id` text,
	`variant_id` text,
	`combo_id` text,
	`parent_line_id` text,
	`name` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_price` integer NOT NULL,
	`currency` text NOT NULL,
	`tax_rate_bp` integer NOT NULL,
	`course` integer DEFAULT 1 NOT NULL,
	`comment` text,
	`prep_station_id` text,
	`kitchen_status` text DEFAULT 'pending' NOT NULL,
	`sent_at` text,
	`reverses_line_id` text,
	`reason` text,
	`seat` integer,
	`user_id` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `product`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`) REFERENCES `product_variant`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`combo_id`) REFERENCES `combo`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_line_ticket_idx` ON `order_line` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `order_line_reverses_idx` ON `order_line` (`reverses_line_id`);--> statement-breakpoint
CREATE TABLE `order_line_modifier` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`line_id` text NOT NULL,
	`modifier_id` text,
	`name` text NOT NULL,
	`price` integer NOT NULL,
	FOREIGN KEY (`line_id`) REFERENCES `order_line`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`modifier_id`) REFERENCES `modifier`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `order_line_modifier_line_idx` ON `order_line_modifier` (`line_id`);--> statement-breakpoint
CREATE TABLE `ticket` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`table_id` text,
	`zone_id` text,
	`tab_name` text,
	`waiter_id` text NOT NULL,
	`covers` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`opened_at` text NOT NULL,
	`closed_at` text,
	`owner_station_id` text NOT NULL,
	`merged_into_id` text,
	FOREIGN KEY (`table_id`) REFERENCES `dining_table`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`zone_id`) REFERENCES `zone`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`waiter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_series_seq_unique` ON `ticket` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `ticket_status_idx` ON `ticket` (`status`);--> statement-breakpoint
CREATE INDEX `ticket_table_idx` ON `ticket` (`table_id`);--> statement-breakpoint
CREATE INDEX `ticket_closed_at_idx` ON `ticket` (`closed_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `ticket_open_table_unique` ON `ticket` (`table_id`) WHERE table_id IS NOT NULL AND status IN ('open', 'bill_requested') AND deleted_at IS NULL;