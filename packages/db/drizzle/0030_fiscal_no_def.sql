-- E13 : pas de DEF (régime déclaratif) — retrait de la file et des éléments du DEF
DROP TABLE `fiscal_queue`;--> statement-breakpoint
DROP TABLE `fiscal_receipt`;--> statement-breakpoint
ALTER TABLE `establishment` DROP COLUMN `fiscal_device`;