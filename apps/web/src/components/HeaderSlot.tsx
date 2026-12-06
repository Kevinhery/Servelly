/**
 * Emplacement de la barre du haut que l'écran courant peut remplir (ex. la
 * recherche de produits de l'écran de commande), via un portail React.
 */
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const HeaderSlotContext = createContext<HTMLElement | null>(null);

/** Affiche `children` dans la barre du haut (rien si elle n'est pas montée). */
export function InHeader({ children }: { children: ReactNode }) {
  const slot = useContext(HeaderSlotContext);
  return slot ? createPortal(children, slot) : null;
}
