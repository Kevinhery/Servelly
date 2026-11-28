import { create } from 'zustand';
import i18n, { type Language } from './i18n';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'restokasa.ui';

interface SavedPrefs {
  theme?: Theme;
  language?: Language;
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
  setTheme(theme: Theme): void;
  setLanguage(language: Language): void;
}

const initial = load();
const prefersDark =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;

export const useUiStore = create<UiState>((set, get) => ({
  theme: initial.theme ?? (prefersDark ? 'dark' : 'light'),
  language: initial.language ?? 'fr',
  setTheme(theme) {
    applyTheme(theme);
    set({ theme });
    save({ theme, language: get().language });
  },
  setLanguage(language) {
    void i18n.changeLanguage(language);
    document.documentElement.lang = language;
    set({ language });
    save({ theme: get().theme, language });
  },
}));

/** Applique les préférences retenues au démarrage. */
export function initUi(): void {
  const { theme, language } = useUiStore.getState();
  applyTheme(theme);
  void i18n.changeLanguage(language);
  document.documentElement.lang = language;
}
