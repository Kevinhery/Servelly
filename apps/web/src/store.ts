import { create } from 'zustand';
import i18n, { type Language } from './i18n';

export type Theme = 'light' | 'dark';
/** Module actif (F17.4) ; Stay arrivera en E18, les licences en E15. */
export type AppModule = 'table' | 'bar';
export const MODULES: readonly AppModule[] = ['table', 'bar'];

const STORAGE_KEY = 'restokasa.ui';

interface SavedPrefs {
  theme?: Theme;
  language?: Language;
  module?: AppModule;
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

function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}

interface UiState {
  theme: Theme;
  language: Language;
  module: AppModule;
  setTheme(theme: Theme): void;
  setLanguage(language: Language): void;
  setModule(module: AppModule): void;
}

const initial = load();
const pick = ({ theme, language, module }: UiState): SavedPrefs => ({ theme, language, module });
const prefersDark =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const useUiStore = create<UiState>((set, get) => ({
  theme: initial.theme ?? (prefersDark ? 'dark' : 'light'),
  language: initial.language ?? 'fr',
  module: initial.module && MODULES.includes(initial.module) ? initial.module : 'table',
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
  const { theme, language } = useUiStore.getState();
  applyTheme(theme);
  void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}

/** Écran de départ du module (chemin relatif au profil) : plan de salle ou comptoir. */
export function startSection(module: AppModule): 'floor' | 'bar' {
  return module === 'bar' ? 'bar' : 'floor';
}
