# Commands — implemented extension

| Command | Behavior |
|---|---|
| `npm ci` | Install exact dependency graph from package-lock.json |
| `npm run dev` | Vite + CRXJS extension HMR (127.0.0.1:5173) |
| `npm run build` / `npm run build:extension` | Type-check + production bundle in dist-extension/ |
| `npm run type-check` | TypeScript strict check |
| `npm run lint` | ESLint and React Hooks rules |
| `npm test` / `npm run test:watch` | Vitest regression tests |
| `npm run test:extension` | Real Chromium smoke with explicit HTTP/AI fixtures; screenshots in .test-reports/ |
| `npm run format` / `npm run format:check` | Prettier on source/config |
| `npm run preview` | Preview production pages; not an extension installation |

There is no `build:web` target yet. See [quickstart](extension-quickstart.md) for browser setup and backend local User ID configuration.


## Preview URLs

Run `npm run preview -- --port 5173 --strictPort` after `npm run build`. Open `http://127.0.0.1:5173/src/extension/options/index.html` for settings or `/src/extension/sidepanel/index.html` for the panel preview. There is no root Web Portal index page. Preview connects to the configured backend but cannot read browser tabs; load `dist-extension/` in Chrome for actual extension behavior. CRXJS is skipped during preview so it does not clean the production extension output.
