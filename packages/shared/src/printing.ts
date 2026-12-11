/**
 * Réglages d'impression (E5 : F3.7, F14.3).
 * Adresse d'imprimante : `tcp:hôte[:port]` (réseau, port 9100 par défaut),
 * `win:NOM_DU_PARTAGE` (USB par le spouleur Windows) ou `file:chemin` (essais).
 */
import { z } from 'zod';

export const PRINTER_TARGET_PATTERN = /^(tcp:[\w.-]+(:\d{1,5})?|win:[\w .-]{1,80}|file:.+)$/;

/** Adresse d'imprimante, ou null (aucune) ; une chaîne vide vaut null. */
export const printerTargetSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim() : v),
  z.string().max(200).regex(PRINTER_TARGET_PATTERN).nullable(),
);

export const printingSettingsSchema = z.object({
  /** Imprimante des tickets de ce poste (tiroir-caisse branché dessus) */
  receiptPrinter: printerTargetSchema,
  paperWidth: z.union([z.literal(58), z.literal(80)]),
  /** Lignes sous l'en-tête (téléphone, mentions), une par ligne */
  receiptHeader: z.string().max(400),
  /** Pied de page, une ligne par ligne */
  receiptFooter: z.string().max(400),
});
export type PrintingSettings = z.infer<typeof printingSettingsSchema>;

export const printJobViewSchema = z.object({
  id: z.string(),
  kind: z.enum(['receipt', 'bill', 'invoice', 'kitchen', 'report', 'drawer', 'credit_note']),
  target: z.string(),
  status: z.enum(['pending', 'done', 'failed']),
  attempts: z.number(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  preview: z.string(),
});
export const printJobListSchema = z.array(printJobViewSchema);
export type PrintJobView = z.infer<typeof printJobViewSchema>;
