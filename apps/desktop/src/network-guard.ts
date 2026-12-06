/**
 * Garde « 100 % hors ligne » (CLAUDE.md §5, NF1.1) : l'application ne doit
 * contacter que le poste lui-même ou le réseau local de l'établissement.
 */

const LOCAL_PROTOCOLS = new Set(['devtools:', 'chrome-extension:', 'data:', 'blob:', 'file:']);

/** Adresse locale ou privée (RFC 1918, lien local, boucle locale). */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === '::1') return true;
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
}

export function isAllowedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (LOCAL_PROTOCOLS.has(u.protocol)) return true;
    if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return false;
    return isLocalHost(u.hostname);
  } catch {
    return false;
  }
}
