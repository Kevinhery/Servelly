/**
 * E9 — page A4 imprimée depuis le navigateur (bon de commande, relevé client).
 * Le contenu est rendu hors écran ; à l'impression, seul lui apparaît.
 */
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function PrintSheet({ children, onDone }: { children: ReactNode; onDone: () => void }) {
  useEffect(() => {
    // Laisse le navigateur peindre la page avant d'ouvrir la boîte d'impression
    const id = window.setTimeout(() => {
      window.print();
      onDone();
    }, 50);
    return () => window.clearTimeout(id);
  }, [onDone]);
  return createPortal(
    <div className="print-sheet" data-testid="print-sheet">
      {children}
    </div>,
    document.body,
  );
}
