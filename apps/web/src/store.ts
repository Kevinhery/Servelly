import { create } from 'zustand';
import i18n, { type Language } from './i18n';

export type Theme = 'light' | 'dark';
/** F16.6 — effets visuels : automatique (selon la machine), complets ou légers */
export type Effects = 'auto' | 'full' | 'light';
/** Module actif (F17.4) ; Stay arrivera en E18, les licences en E15. */
export type AppModule = 'table' | 'bar' | 'stay';
export const MODULES: readonly AppModule[] = ['table', 'bar', 'stay'];

const STORAGE_KEY = 'restokasa.ui';

interface SavedPrefs {
  theme?: Theme;
  language?: Language;
  module?: AppModule;
  effects?: Effects;
}

// Préférences d'affichage propres à l'appareil (le stockage peut être indisponible)
function load(): SavedPrefs {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as SavedPrefs;
  } catch {
    return {};
  }
}

function save(prefs: SavedPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignoré : la préférence ne sera simplement pas retenue
  }
}

/** Petite machine (≤ 4 cœurs ou ≤ 4 Go) ou demande système de moins d'animations */
export function isModestDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (
    (nav.hardwareConcurrency ?? 8) <= 4 ||
    (nav.deviceMemory ?? 8) <= 4 ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

function applyEffects(effects: Effects): void {
  const light = effects === 'light' || (effects === 'auto' && isModestDevice());
  document.documentElement.classList.toggle('fx-light', light);
}

function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}

interface UiState {
  theme: Theme;
  language: Language;
  module: AppModule;
  effects: Effects;
  setTheme(theme: Theme): void;
  setEffects(effects: Effects): void;
  setLanguage(language: Language): void;
  setModule(module: AppModule): void;
}

const initial = load();
const pick = ({ theme, language, module, effects }: UiState): SavedPrefs => ({
  theme,
  language,
  module,
  effects,
});
const prefersDark =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const useUiStore = create<UiState>((set, get) => ({
  theme: initial.theme ?? (prefersDark ? 'dark' : 'light'),
  language: initial.language ?? 'fr',
  module: initial.module && MODULES.includes(initial.module) ? initial.module : 'table',
  effects: initial.effects ?? 'auto',
  setEffects(effects) {
    applyEffects(effects);
    set({ effects });
    save({ ...pick(get()), effects });
  },
  setTheme(theme) {
    applyTheme(theme);
    set({ theme });
    save({ ...pick(get()), theme });
  },
  setLanguage(language) {
    void i18n.changeLanguage(language);
    document.documentElement.lang = language;
    set({ language });
    save({ ...pick(get()), language });
  },
  setModule(module) {
    set({ module });
    save({ ...pick(get()), module });
  },
}));

/** Applique les préférences retenues au démarrage. */
export function initUi(): void {
  const { theme, language, effects } = useUiStore.getState();
  applyTheme(theme);
  applyEffects(effects);
  void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

/** Écran de départ du module (chemin relatif au profil) : plan de salle, comptoir ou planning. */
export function startSection(module: AppModule): 'floor' | 'bar' | 'planning' {
  return module === 'bar' ? 'bar' : module === 'stay' ? 'planning' : 'floor';
}
