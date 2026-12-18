import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  applyTheme,
  CONTRAST_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type RhContrast,
  type RhTheme,
} from "./tokens";

type ThemeContextValue = {
  theme: RhTheme;
  contrast: RhContrast;
  setTheme: (theme: RhTheme) => void;
  setContrast: (contrast: RhContrast) => void;
  toggleTheme: () => void;
  toggleContrast: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStored(key: string, fallback: string): string {
  try {
    return window.localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * FE-02 theme provider for standard-DOM surfaces (popup, side panel, web portal).
 * Re-binds `data-theme` / `data-contrast` on `<html>` so the token variables flip
 * instantly; choices persist in localStorage (settings-store sync lands with FE-05).
 * Closed shadow roots bind the same attributes on their host element — the token
 * stylesheet covers both `:root[...]` and `:host([...])` selectors.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<RhTheme>(() =>
    readStored(THEME_STORAGE_KEY, "light") === "dark" ? "dark" : "light",
  );
  const [contrast, setContrastState] = useState<RhContrast>(() =>
    readStored(CONTRAST_STORAGE_KEY, "normal") === "high" ? "high" : "normal",
  );

  useEffect(() => {
    applyTheme(document.documentElement, theme, contrast);
  }, [theme, contrast]);

  const setTheme = useCallback((next: RhTheme) => {
    setThemeState(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      /* storage unavailable — theme stays for the session only */
    }
  }, []);

  const setContrast = useCallback((next: RhContrast) => {
    setContrastState(next);
    try {
      window.localStorage.setItem(CONTRAST_STORAGE_KEY, next);
    } catch {
      /* session-only fallback */
    }
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      contrast,
      setTheme,
      setContrast,
      toggleTheme: () => setTheme(theme === "light" ? "dark" : "light"),
      toggleContrast: () => setContrast(contrast === "normal" ? "high" : "normal"),
    }),
    [theme, contrast, setTheme, setContrast],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within <ThemeProvider>");
  return ctx;
}

/**
 * Non-throwing variant for components that can self-provide the context when
 * mounted outside a provider (PortalNav renders its own <ThemeProvider> around
 * the navbar controls when the host page has none — e.g. isolated tests).
 */
export function useThemeOptional(): ThemeContextValue | null {
  return useContext(ThemeContext);
}
