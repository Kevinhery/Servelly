-- Journal d'audit en ajout seul (CLAUDE.md §5) : toute modification ou suppression est refusée.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log est en ajout seul : modification interdite');
END;
--> statement-breakpoint
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log est en ajout seul : suppression interdite');
END;
