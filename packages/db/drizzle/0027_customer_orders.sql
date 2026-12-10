CREATE TABLE `customer_order` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`source` text NOT NULL,
	`table_id` text,
	`label` text,
	`number` integer NOT NULL,
	`items_json` text NOT NULL,
	`note` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`ticket_id` text,
	`device_id` text,
	`handled_by` text,
	`reason` text
);
--> statement-breakpoint
CREATE INDEX `customer_order_status_idx` ON `customer_order` (`status`);