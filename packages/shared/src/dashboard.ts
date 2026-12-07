/**
 * E10 (règle 9) — graphiques et alertes du tableau de bord du gérant (F1.2).
 */
import { z } from 'zod';

/** Règle 9 — alertes du tableau de bord */
export const dashboardAlertsSchema = z.object({
  lowStock: z.array(z.object({ id: z.string(), name: z.string() })),
  staleCashSessions: z.array(z.object({ id: z.string(), userName: z.string(), openedAt: z.string() })),
  lateUploads: z.number().int(),
  overdueInvoices: z.array(
    z.object({ id: z.string(), supplierName: z.string(), number: z.string(), dueDate: z.string() }),
  ),
});
export type DashboardAlerts = z.infer<typeof dashboardAlertsSchema>;

export const dashboardChartsSchema = z.object({
  /** Même jour de la semaine dernière, heure par heure (équivalent FC) */
  hourlyLastWeekCdf: z.array(z.number().int()).length(24),
  /** 30 derniers jours (le dernier = aujourd'hui) ; les 7 derniers en sont la fin */
  days: z.array(z.object({ day: z.string(), netInCdf: z.number().int() })),
});
export type DashboardCharts = z.infer<typeof dashboardChartsSchema>;
