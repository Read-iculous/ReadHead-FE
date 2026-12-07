# Commands — ReadHead-FE

> **FE-01 scaffold state (2026-12-07, branch `feat/fe01-scaffold`)**: all commands below run against the rebuilt scaffold (Vite 8 + CRXJS 3, strict TS 5.9, ESLint 10). Surfaces render scaffold placeholders; full behavior is re-delivered by the porting tasks (FE-02..FE-42). The old `test:extension` Chromium smoke script was not ported yet — it returns with FE-23/FE-32.

| Command | Behavior |
|---|---|
| `npm ci` | Install exact dependency graph from package-lock.json |
| `npm run dev` | Vite + CRXJS extension HMR (127.0.0.1:5173) |
| `npm run build` / `npm run build:extension` | Type-check + production extension bundle in `dist-extension/` |
| `npm run dev:web` | Web portal SPA dev server (127.0.0.1:5174, Spec v2 single entry) |
| `npm run build:web` | Type-check + web portal production bundle in `dist-web/` |
| `npm run preview:web` | Preview the web portal build (127.0.0.1:5174) |
| `npm run type-check` | TypeScript strict check (`tsc --noEmit`) |
| `npm run lint` | ESLint 10 flat config + React Hooks rules |
| `npm test` / `npm run test:watch` | Vitest (jsdom) regression tests |
| `npm run test:extension` | E2E scaffold smoke — builds, then loads `dist-extension/` in real Chromium (Playwright) and checks SW + popup/sidepanel mounts |
| `npm run format` / `npm run format:check` | Prettier on source/config |
| `npm run preview` | Preview the extension build output; not an extension installation |

See [quickstart](extension-quickstart.md) for browser setup and backend local User ID configuration.

> **Browser note**: `test:extension` uses the Playwright-bundled Chromium (`channel: "chromium"`) because branded Chrome/Edge ≥137 ignores the `--load-extension` flag. `SMOKE_HEADED=1` runs headed; `SMOKE_CHANNEL=chrome` forces system Chrome (will fail to load the extension on modern branded builds).

## Preview URLs

Run `npm run preview -- --port 5173 --strictPort` after `npm run build`. Open `http://127.0.0.1:5173/src/extension/sidepanel/index.html` for the panel preview or `/src/extension/popup/index.html` for the popup. There is **no Options page anymore** (Spec v2: settings live on the web portal). The web portal preview runs separately via `npm run preview:web` (port 5174, `http://127.0.0.1:5174/`). Preview connects to the configured backend but cannot read browser tabs; load `dist-extension/` in Chrome for actual extension behavior. CRXJS is skipped during preview so it does not clean the production extension output.
