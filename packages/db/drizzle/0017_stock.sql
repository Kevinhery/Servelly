CREATE TABLE `inventory` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`warehouse_id` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`started_by` text,
	`closed_at` text,
	`closed_by` text,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouse`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`started_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`closed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `inventory_count` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`inventory_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`counted` integer NOT NULL,
	`expected_at_count` integer NOT NULL,
	`counted_at` text NOT NULL,
	`user_id` text,
	FOREIGN KEY (`inventory_id`) REFERENCES `inventory`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inventory_count_unique` ON `inventory_count` (`inventory_id`,`stock_item_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `recipe_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`owner_type` text NOT NULL,
	`owner_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`quantity` integer NOT NULL,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `recipe_line_owner_idx` ON `recipe_line` (`owner_type`,`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_line_unique` ON `recipe_line` (`owner_type`,`owner_id`,`stock_item_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE TABLE `stock_item` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`base_unit` text NOT NULL,
	`min_level` integer DEFAULT 0 NOT NULL,
	`target_level` integer DEFAULT 0 NOT NULL,
	`purchase_unit` text,
	`cost_currency` text DEFAULT 'USD' NOT NULL,
	`cost_scaled` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stock_movement` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`stock_item_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`type` text NOT NULL,
	`quantity` integer NOT NULL,
	`unit_cost_scaled` integer DEFAULT 0 NOT NULL,
	`cost_currency` text DEFAULT 'USD' NOT NULL,
	`reason` text,
	`order_line_id` text,
	`credit_note_id` text,
	`inventory_id` text,
	`group_id` text,
	`user_id` text,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouse`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stock_movement_item_wh_idx` ON `stock_movement` (`stock_item_id`,`warehouse_id`);--> statement-breakpoint
CREATE INDEX `stock_movement_line_idx` ON `stock_movement` (`order_line_id`);--> statement-breakpoint
CREATE INDEX `stock_movement_created_idx` ON `stock_movement` (`created_at`);--> statement-breakpoint
CREATE TABLE `unit_conversion` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`stock_item_id` text NOT NULL,
	`name` text NOT NULL,
	`factor` integer NOT NULL,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `unit_conversion_item_idx` ON `unit_conversion` (`stock_item_id`);--> statement-breakpoint
CREATE TABLE `warehouse` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `prep_station` ADD `warehouse_id` text;--> statement-breakpoint
CREATE TRIGGER stock_movement_no_update BEFORE UPDATE ON stock_movement
BEGIN
  SELECT RAISE(ABORT, 'stock_movement est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER stock_movement_no_delete BEFORE DELETE ON stock_movement
BEGIN
  SELECT RAISE(ABORT, 'stock_movement est en ajout seul : suppression interdite');
END;
