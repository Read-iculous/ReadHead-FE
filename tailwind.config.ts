import type { Config } from "tailwindcss";

/**
 * ReadHead design system (FE-02, per .docs/ui/design-system.md).
 * All semantic colors are CSS variables (`--rh-*`) so dark and high-contrast
 * themes toggle instantly via variable re-binding — no component re-render:
 * standard surfaces re-bind on <html data-theme data-contrast>, closed
 * shadow roots re-bind on their host element (see shared/styles/shadow-dom.css).
 */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        border: "hsl(var(--rh-border) / <alpha-value>)",
        input: "hsl(var(--rh-input) / <alpha-value>)",
        ring: "hsl(var(--rh-ring) / <alpha-value>)",
        background: "hsl(var(--rh-background) / <alpha-value>)",
        foreground: "hsl(var(--rh-foreground) / <alpha-value>)",
        primary: {
          DEFAULT: "hsl(var(--rh-primary) / <alpha-value>)",
          foreground: "hsl(var(--rh-primary-foreground) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "hsl(var(--rh-secondary) / <alpha-value>)",
          foreground: "hsl(var(--rh-secondary-foreground) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "hsl(var(--rh-accent) / <alpha-value>)",
          foreground: "hsl(var(--rh-accent-foreground) / <alpha-value>)",
        },
        destructive: {
          DEFAULT: "hsl(var(--rh-destructive) / <alpha-value>)",
          foreground: "hsl(var(--rh-destructive-foreground) / <alpha-value>)",
        },
        success: {
          DEFAULT: "hsl(var(--rh-success) / <alpha-value>)",
          foreground: "hsl(var(--rh-success-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "hsl(var(--rh-muted) / <alpha-value>)",
          foreground: "hsl(var(--rh-muted-foreground) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "hsl(var(--rh-popover) / <alpha-value>)",
          foreground: "hsl(var(--rh-popover-foreground) / <alpha-value>)",
        },
        card: {
          DEFAULT: "hsl(var(--rh-card) / <alpha-value>)",
          foreground: "hsl(var(--rh-card-foreground) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["Inter", "-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"],
        mono: ["JetBrains Mono", "Fira Code", "monospace"],
      },
      borderRadius: {
        lg: "var(--rh-radius)",
        md: "calc(var(--rh-radius) - 2px)",
        sm: "calc(var(--rh-radius) - 4px)",
      },
      keyframes: {
        "rh-shimmer": {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
        "rh-toast-slide-in": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "rh-shimmer": "rh-shimmer 1.8s linear infinite",
        "rh-toast-in": "rh-toast-slide-in 160ms ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;
