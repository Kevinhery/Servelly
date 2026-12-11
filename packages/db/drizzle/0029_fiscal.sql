CREATE TABLE `fiscal_invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`ticket_id` text,
	`booking_id` text,
	`issued_at` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `ticket`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booking_id`) REFERENCES `booking`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_invoice_series_seq_unique` ON `fiscal_invoice` (`series`,`seq`);--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_invoice_ticket_unique` ON `fiscal_invoice` (`ticket_id`) WHERE ticket_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_invoice_booking_unique` ON `fiscal_invoice` (`booking_id`) WHERE booking_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `fiscal_invoice_issued_idx` ON `fiscal_invoice` (`issued_at`);--> statement-breakpoint
CREATE TABLE `fiscal_queue` (
	`doc_id` text PRIMARY KEY NOT NULL,
	`doc_type` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`last_attempt_at` text,
	`next_attempt_at` text
);
--> statement-breakpoint
CREATE TABLE `fiscal_receipt` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`doc_type` text NOT NULL,
	`doc_id` text NOT NULL,
	`device_id` text NOT NULL,
	`code` text NOT NULL,
	`counters` text NOT NULL,
	`signed_at` text NOT NULL,
	`qr` text NOT NULL,
	`signature` text,
	`simulated` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_receipt_doc_unique` ON `fiscal_receipt` (`doc_type`,`doc_id`);--> statement-breakpoint
ALTER TABLE `establishment` ADD `fiscal_device` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
-- F15.1 : une facture numérotée et un élément du DEF ne changent jamais
CREATE TRIGGER fiscal_invoice_no_update BEFORE UPDATE ON fiscal_invoice
BEGIN
  SELECT RAISE(ABORT, 'fiscal_invoice est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER fiscal_invoice_no_delete BEFORE DELETE ON fiscal_invoice
BEGIN
  SELECT RAISE(ABORT, 'fiscal_invoice est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER fiscal_receipt_no_update BEFORE UPDATE ON fiscal_receipt
BEGIN
  SELECT RAISE(ABORT, 'fiscal_receipt est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER fiscal_receipt_no_delete BEFORE DELETE ON fiscal_receipt
BEGIN
  SELECT RAISE(ABORT, 'fiscal_receipt est en ajout seul : suppression interdite');
END;
