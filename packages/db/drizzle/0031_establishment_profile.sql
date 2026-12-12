CREATE TABLE `establishment_profile` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`establishment_id` text NOT NULL,
	`effective_from` text NOT NULL,
	`name` text NOT NULL,
	`legal_name` text,
	`address` text,
	`city` text,
	`phone` text,
	`email` text,
	`tax_id` text,
	`rccm` text,
	`id_nat` text,
	`logo_raster` text,
	FOREIGN KEY (`establishment_id`) REFERENCES `establishment`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `establishment_profile_from_idx` ON `establishment_profile` (`effective_from`);--> statement-breakpoint
ALTER TABLE `establishment` ADD `id_nat` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `legal_name` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `city` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `phone` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `email` text;--> statement-breakpoint
ALTER TABLE `establishment` ADD `logo_raster` text;--> statement-breakpoint
CREATE TRIGGER establishment_profile_no_update BEFORE UPDATE ON establishment_profile
BEGIN
  SELECT RAISE(ABORT, 'establishment_profile est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER establishment_profile_no_delete BEFORE DELETE ON establishment_profile
BEGIN
  SELECT RAISE(ABORT, 'establishment_profile est en ajout seul : suppression interdite');
END;
