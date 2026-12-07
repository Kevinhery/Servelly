CREATE TABLE `customer_settlement` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`customer_id` text NOT NULL,
	`method` text NOT NULL,
	`operator` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`debt_currency` text NOT NULL,
	`debt_amount` integer NOT NULL,
	`rate_scaled` integer NOT NULL,
	`reference` text,
	`cash_session_id` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customer`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_session_id`) REFERENCES `cash_session`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `customer_settlement_series_seq_unique` ON `customer_settlement` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `customer_settlement_session_idx` ON `customer_settlement` (`cash_session_id`);--> statement-breakpoint
CREATE INDEX `customer_settlement_customer_idx` ON `customer_settlement` (`customer_id`);--> statement-breakpoint
CREATE TABLE `goods_receipt` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`supplier_id` text NOT NULL,
	`purchase_order_id` text,
	`delivery_ref` text,
	`note` text,
	`user_id` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_order`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goods_receipt_series_seq_unique` ON `goods_receipt` (`series`,`seq`);--> statement-breakpoint
CREATE INDEX `goods_receipt_supplier_idx` ON `goods_receipt` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `goods_receipt_order_idx` ON `goods_receipt` (`purchase_order_id`);--> statement-breakpoint
CREATE TABLE `goods_receipt_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`goods_receipt_id` text NOT NULL,
	`purchase_order_line_id` text,
	`stock_item_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`purchase_unit` text,
	`pack_factor` integer DEFAULT 1 NOT NULL,
	`quantity` integer NOT NULL,
	`currency` text NOT NULL,
	`unit_price` integer NOT NULL,
	`stock_movement_id` text,
	FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipt`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`purchase_order_line_id`) REFERENCES `purchase_order_line`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouse`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `goods_receipt_line_receipt_idx` ON `goods_receipt_line` (`goods_receipt_id`);--> statement-breakpoint
CREATE INDEX `goods_receipt_line_order_line_idx` ON `goods_receipt_line` (`purchase_order_line_id`);--> statement-breakpoint
CREATE TABLE `purchase_order` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`seq` integer NOT NULL,
	`supplier_id` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`warehouse_id` text,
	`note` text,
	`expected_at` text,
	`sent_at` text,
	`created_by` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouse`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `purchase_order_seq_unique` ON `purchase_order` (`seq`);--> statement-breakpoint
CREATE INDEX `purchase_order_supplier_idx` ON `purchase_order` (`supplier_id`);--> statement-breakpoint
CREATE TABLE `purchase_order_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`purchase_order_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`purchase_unit` text,
	`pack_factor` integer DEFAULT 1 NOT NULL,
	`quantity` integer NOT NULL,
	`currency` text NOT NULL,
	`unit_price` integer NOT NULL,
	FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_order`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `purchase_order_line_order_idx` ON `purchase_order_line` (`purchase_order_id`);--> statement-breakpoint
CREATE TABLE `supplier` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`name` text NOT NULL,
	`phone` text,
	`contact` text,
	`nif` text,
	`note` text
);
--> statement-breakpoint
CREATE TABLE `supplier_invoice` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`supplier_id` text NOT NULL,
	`number` text NOT NULL,
	`invoice_date` text NOT NULL,
	`due_date` text,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`goods_receipt_ids` text,
	`note` text,
	`user_id` text,
	`approved_by` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `supplier_invoice_supplier_idx` ON `supplier_invoice` (`supplier_id`);--> statement-breakpoint
CREATE TABLE `supplier_payment` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`supplier_id` text NOT NULL,
	`supplier_invoice_id` text,
	`method` text NOT NULL,
	`currency` text NOT NULL,
	`amount` integer NOT NULL,
	`reference` text,
	`cash_outflow_id` text,
	`user_id` text,
	`approved_by` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_invoice_id`) REFERENCES `supplier_invoice`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_outflow_id`) REFERENCES `cash_outflow`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `supplier_payment_supplier_idx` ON `supplier_payment` (`supplier_id`);--> statement-breakpoint
CREATE TABLE `supplier_price` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`supplier_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`pack_factor` integer NOT NULL,
	`currency` text NOT NULL,
	`price` integer NOT NULL,
	`source` text NOT NULL,
	`goods_receipt_id` text,
	`user_id` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `supplier_price_item_idx` ON `supplier_price` (`supplier_id`,`stock_item_id`);--> statement-breakpoint
CREATE TABLE `supplier_product` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`supplier_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`purchase_unit` text,
	`pack_factor` integer DEFAULT 1 NOT NULL,
	`currency` text NOT NULL,
	`price` integer NOT NULL,
	`reference` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_product_unique` ON `supplier_product` (`supplier_id`,`stock_item_id`) WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `supplier_product_item_idx` ON `supplier_product` (`stock_item_id`);--> statement-breakpoint
CREATE TABLE `supplier_return` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`number` text NOT NULL,
	`series` text NOT NULL,
	`seq` integer NOT NULL,
	`supplier_id` text NOT NULL,
	`goods_receipt_id` text,
	`reason` text NOT NULL,
	`user_id` text,
	`approved_by` text,
	FOREIGN KEY (`supplier_id`) REFERENCES `supplier`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipt`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `supplier_return_series_seq_unique` ON `supplier_return` (`series`,`seq`);--> statement-breakpoint
CREATE TABLE `supplier_return_line` (
	`id` text PRIMARY KEY NOT NULL,
	`station_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	`supplier_return_id` text NOT NULL,
	`stock_item_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`quantity` integer NOT NULL,
	`stock_movement_id` text,
	FOREIGN KEY (`supplier_return_id`) REFERENCES `supplier_return`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`stock_item_id`) REFERENCES `stock_item`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouse`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `supplier_return_line_return_idx` ON `supplier_return_line` (`supplier_return_id`);--> statement-breakpoint
ALTER TABLE `ticket` ADD `customer_id` text;--> statement-breakpoint
ALTER TABLE `customer` ADD `company` text;--> statement-breakpoint
ALTER TABLE `customer` ADD `nif` text;--> statement-breakpoint
ALTER TABLE `customer_ledger` ADD `settlement_id` text;--> statement-breakpoint
CREATE TRIGGER supplier_price_no_update BEFORE UPDATE ON supplier_price
BEGIN
  SELECT RAISE(ABORT, 'supplier_price est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_price_no_delete BEFORE DELETE ON supplier_price
BEGIN
  SELECT RAISE(ABORT, 'supplier_price est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_no_update BEFORE UPDATE ON goods_receipt
BEGIN
  SELECT RAISE(ABORT, 'goods_receipt est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_no_delete BEFORE DELETE ON goods_receipt
BEGIN
  SELECT RAISE(ABORT, 'goods_receipt est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_line_no_update BEFORE UPDATE ON goods_receipt_line
BEGIN
  SELECT RAISE(ABORT, 'goods_receipt_line est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER goods_receipt_line_no_delete BEFORE DELETE ON goods_receipt_line
BEGIN
  SELECT RAISE(ABORT, 'goods_receipt_line est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_return_no_update BEFORE UPDATE ON supplier_return
BEGIN
  SELECT RAISE(ABORT, 'supplier_return est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_return_no_delete BEFORE DELETE ON supplier_return
BEGIN
  SELECT RAISE(ABORT, 'supplier_return est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_return_line_no_update BEFORE UPDATE ON supplier_return_line
BEGIN
  SELECT RAISE(ABORT, 'supplier_return_line est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_return_line_no_delete BEFORE DELETE ON supplier_return_line
BEGIN
  SELECT RAISE(ABORT, 'supplier_return_line est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_invoice_no_update BEFORE UPDATE ON supplier_invoice
BEGIN
  SELECT RAISE(ABORT, 'supplier_invoice est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_invoice_no_delete BEFORE DELETE ON supplier_invoice
BEGIN
  SELECT RAISE(ABORT, 'supplier_invoice est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_payment_no_update BEFORE UPDATE ON supplier_payment
BEGIN
  SELECT RAISE(ABORT, 'supplier_payment est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER supplier_payment_no_delete BEFORE DELETE ON supplier_payment
BEGIN
  SELECT RAISE(ABORT, 'supplier_payment est en ajout seul : suppression interdite');
END;
--> statement-breakpoint
CREATE TRIGGER customer_settlement_no_update BEFORE UPDATE ON customer_settlement
BEGIN
  SELECT RAISE(ABORT, 'customer_settlement est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER customer_settlement_no_delete BEFORE DELETE ON customer_settlement
BEGIN
  SELECT RAISE(ABORT, 'customer_settlement est en ajout seul : suppression interdite');
END;
