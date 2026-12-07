CREATE TABLE `sale_day_total` (
	`day` text NOT NULL,
	`dim` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`quantity` integer NOT NULL,
	`gross_cdf` integer NOT NULL,
	`gross_usd` integer NOT NULL,
	`discount_cdf` integer NOT NULL,
	`discount_usd` integer NOT NULL,
	`net_cdf` integer NOT NULL,
	`net_usd` integer NOT NULL,
	`net_ht_cdf` integer NOT NULL,
	`net_ht_usd` integer NOT NULL,
	`credited_cdf` integer NOT NULL,
	`credited_usd` integer NOT NULL,
	`net_in_cdf` integer NOT NULL,
	`net_ht_in_cdf` integer NOT NULL,
	`cost_in_cdf` integer NOT NULL,
	`tickets` integer NOT NULL,
	`no_recipe` integer NOT NULL,
	PRIMARY KEY(`day`, `dim`, `key`)
);
--> statement-breakpoint
CREATE TABLE `sale_line` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`at` text NOT NULL,
	`day` text NOT NULL,
	`hour` integer NOT NULL,
	`ticket_id` text NOT NULL,
	`ticket_number` text NOT NULL,
	`order_line_id` text NOT NULL,
	`credit_note_id` text DEFAULT '' NOT NULL,
	`sale_station_id` text NOT NULL,
	`waiter_id` text NOT NULL,
	`cashier_id` text NOT NULL,
	`product_id` text,
	`variant_id` text,
	`combo_id` text,
	`family_id` text,
	`name` text NOT NULL,
	`quantity` integer NOT NULL,
	`currency` text NOT NULL,
	`gross` integer NOT NULL,
	`discount` integer NOT NULL,
	`net` integer NOT NULL,
	`net_ht` integer NOT NULL,
	`tax_rate_bp` integer NOT NULL,
	`rate_scaled` integer NOT NULL,
	`net_cdf` integer NOT NULL,
	`net_ht_cdf` integer NOT NULL,
	`cost_cdf` integer NOT NULL,
	`cost_usd` integer NOT NULL,
	`cost_in_cdf` integer NOT NULL,
	`no_recipe` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sale_line_unique` ON `sale_line` (`kind`,`order_line_id`,`credit_note_id`);--> statement-breakpoint
CREATE INDEX `sale_line_at_idx` ON `sale_line` (`at`);--> statement-breakpoint
CREATE INDEX `sale_line_ticket_idx` ON `sale_line` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `sale_line_credit_note_idx` ON `sale_line` (`credit_note_id`);--> statement-breakpoint
ALTER TABLE `user` ADD `commission_bp` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TRIGGER `sale_line_no_update` BEFORE UPDATE ON `sale_line` BEGIN SELECT RAISE(ABORT, 'sale_line est en ajout seul : une vente détaillée ne se modifie pas'); END;
