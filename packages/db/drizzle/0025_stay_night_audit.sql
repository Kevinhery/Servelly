ALTER TABLE `establishment` ADD `stay_tax_mode` text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `stay_tax_amount` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `stay_tax_currency` text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE `establishment` ADD `invoice_notes` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `room` ADD `status_reason` text;