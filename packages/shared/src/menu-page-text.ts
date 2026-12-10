/**
 * E11 (F5.2) — textes de la page légère du menu QR (servie sans React).
 * Même règle que l'interface : français par défaut, anglais aussi.
 */
export const MENU_PAGE_TEXT = {
  fr: {
    title: 'Menu',
    table: 'Table {table}',
    loading: 'Chargement du menu…',
    unknown: 'Ce QR code ne marche plus. Demandez au serveur.',
    offline: 'Le menu ne répond pas. Vérifiez le Wi-Fi de l’établissement.',
    all: 'Tout',
    add: 'Ajouter',
    cart: 'Ma commande',
    note: 'Une précision pour le serveur ?',
    send: 'Envoyer la commande',
    sending: 'Envoi…',
    empty: 'Choisissez vos articles.',
    pending: 'Commande n° {n} envoyée. Un serveur va la confirmer.',
    accepted: 'Commande n° {n} confirmée par le serveur. Merci !',
    refused: 'Commande n° {n} refusée : {reason}',
    again: 'Nouvelle commande',
    tooMany: 'Plusieurs commandes attendent déjà le serveur. Patientez un instant.',
    error: 'La commande n’est pas partie. Réessayez ou appelez le serveur.',
    priceNote: 'Prix indicatifs : le serveur confirme la commande et l’addition.',
  },
  en: {
    title: 'Menu',
    table: 'Table {table}',
    loading: 'Loading the menu…',
    unknown: 'This QR code no longer works. Please ask the waiter.',
    offline: 'The menu is not responding. Check the venue’s Wi-Fi.',
    all: 'All',
    add: 'Add',
    cart: 'My order',
    note: 'Anything to tell the waiter?',
    send: 'Send my order',
    sending: 'Sending…',
    empty: 'Choose your items.',
    pending: 'Order no. {n} sent. A waiter will confirm it.',
    accepted: 'Order no. {n} confirmed by the waiter. Thank you!',
    refused: 'Order no. {n} declined: {reason}',
    again: 'New order',
    tooMany: 'Several orders are already waiting for the waiter. Please wait a moment.',
    error: 'The order was not sent. Try again or call the waiter.',
    priceNote: 'Prices are indicative: the waiter confirms the order and the bill.',
  },
} as const;
export type MenuPageText = Record<keyof (typeof MENU_PAGE_TEXT)['fr'], string>;
