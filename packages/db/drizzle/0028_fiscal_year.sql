CREATE TABLE `fiscal_year` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`year` integer NOT NULL,
	`report_json` text NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_year_year_unique` ON `fiscal_year` (`year`);--> statement-breakpoint
-- F14.1 : un exercice clôturé n'est jamais modifié ni supprimé
CREATE TRIGGER fiscal_year_no_update BEFORE UPDATE ON fiscal_year
BEGIN
  SELECT RAISE(ABORT, 'fiscal_year est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER fiscal_year_no_delete BEFORE DELETE ON fiscal_year
BEGIN
  SELECT RAISE(ABORT, 'fiscal_year est en ajout seul : suppression interdite');
END;
