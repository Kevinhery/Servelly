/**
 * Jeton de l'appareil appairé (E6 : F2.12). Gardé dans le stockage local de
 * l'appareil : il survit à la fermeture de l'onglet, contrairement à la
 * session du personnel (PIN). Absent sur le poste principal.
 */
const KEY = 'restokasa.device';

export interface StoredDevice {
  token: string;
  type: 'mobile' | 'kds' | 'station' | 'kiosk';
  name: string;
  home: string;
}

export function loadDevice(): StoredDevice | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as StoredDevice) : null;
  } catch {
    return null;
  }
}

export function saveDevice(device: StoredDevice | null): void {
  try {
    if (device) localStorage.setItem(KEY, JSON.stringify(device));
    else localStorage.removeItem(KEY);
  } catch {
    // stockage indisponible : l'appareil devra être appairé de nouveau
  }
}

export const deviceToken = (): string | null => loadDevice()?.token ?? null;
