# Dependencies — ReadHead-FE

> [!WARNING]
> **Pins superseded by the FE-01 scaffold rebuild (2026-12-07)**: the rebuilt `package.json` on `feat/fe01-scaffold` is now the source of truth for what is actually installed — latest-stable verified combo: Vite 8.4.1, `@crxjs/vite-plugin` 3.0.0, TypeScript 5.9.3 (TS 7 blocked by typescript-eslint peer `<6.1`), ESLint 10.16.0, React 18.3.1 (per AGENTS.md stack), react-router-dom 7.18, @tanstack/react-query 5.108. The tables below describe the *previous* build's pin policy and are kept for the porting tasks (FE-02+) to add remaining dependencies from.

> **Version authority**: this file is the single source of truth for version pins. Where `technical/tech-stack.md` or any task mentions a different range, **this file wins** (aligned 2026-12-05; previously `tech-stack.md` drifted on axios/TypeScript/Vite pins).

## Production Dependencies (`dependencies`)

| Package | Version | Purpose |
|---|---|---|
| `react` | `^18.2.0` | Core UI engine |
| `react-dom` | `^18.2.0` | DOM rendering and Shadow DOM portals |
| `react-router-dom` | `^6.22.0` | Client routing for Web Management Portal |
| `zustand` | `^4.5.0` | Synchronous state store |
| `@tanstack/react-query` | `^5.25.0` | Asynchronous server caching & synchronization |
| `axios` | `^1.6.7` | HTTP REST client with JWT refresh interceptors |
| `lucide-react` | `^0.350.0` | Iconography suite |
| `@radix-ui/react-dialog` | `^1.0.5` | Accessible modal dialog primitives |
| `@radix-ui/react-dropdown-menu` | `^2.0.6` | Accessible menu primitives |
| `@radix-ui/react-tooltip` | `^1.0.7` | Accessible tooltip primitives |
| `@radix-ui/react-switch` | `^1.0.3` | Accessible toggle primitives |
| `@radix-ui/react-tabs` | `^1.0.4` | Accessible tabbed navigation |
| `clsx` + `tailwind-merge` | `^2.0.0` | Dynamic CSS class merging for Shadcn/ui |
| `react-markdown` | `^9.0.1` | Renders Markdown emitted by AI stream |
| `remark-gfm` | `^4.0.0` | GitHub-flavored markdown (tables, checklists) |
| `rehype-katex` + `katex` | `^7.0.0` | LaTeX mathematical equation rendering |
| `@mozilla/readability` | `^0.5.0` | Clean web article extraction from DOM |
| `pdfjs-dist` | `^4.0.0` | Client-side zero-binary PDF text extraction (max 100KB extract) |
| `zod` | `^3.22.4` | Runtime schema validation |
| `i18next` | `^23.10.0` | Internationalization framework (translation lookup, fallback chains) |
| `react-i18next` | `^14.1.0` | React bindings for i18next (`useTranslation`, `Trans`) |
| `framer-motion` | `^11.0.0` | Surface transitions & micro-interactions (per `technical/tech-stack.md`; respects `prefers-reduced-motion`) |
| `recharts` | `^2.12.0` | Dashboard charts — user usage/quiz progress (FE-20/FE-26) and admin telemetry (FE-21); shared theming in `src/web/charts/` |
| `dompurify` | `^3.0.0` | HTML sanitization for any `dangerouslySetInnerHTML` sink (`technical/auth-flow.md` §XSS mitigations; paired with `@types/dompurify`) |
| `react-hook-form` | `^7.50.0` | Form state for settings/auth forms (paired with `zod` resolvers — FE-15/FE-20) |
| `prismjs` | `^1.29.0` | Code syntax highlighting in `MarkdownViewer` (FE-12; tech-stack previously listed "prismjs **or** shiki" — **prismjs** is chosen, bundled locally, no CDN) |

## Development Dependencies (`devDependencies`)

| Package | Version | Purpose |
|---|---|---|
| `typescript` | `^5.3.3` | TypeScript compiler |
| `vite` | `^5.1.4` | Fast bundler & HMR server |
| `@crxjs/vite-plugin` | `^2.0.0-beta.23`| Chrome Extension Manifest V3 bundler |
| `@types/chrome` | `^0.0.260` | Official Chrome Extension type definitions |
| `@types/react` | `^18.2.58` | React type definitions |
| `@types/react-dom` | `^18.2.19` | React DOM type definitions |
| `tailwindcss` | `^3.4.1` | Utility CSS framework |
| `postcss` + `autoprefixer`| `^8.4.35` | CSS processing pipeline |
| `vitest` | `^1.3.1` | Unit test runner |
| `@testing-library/react` | `^14.2.1` | React component testing |
| `jsdom` | `^24.0.0` | DOM environment simulation for tests |
| `eslint` | `^8.57.0` | Code quality linter |
| `prettier` | `^3.2.5` | Code formatting engine |
| `vitest-chrome` | `^0.5.0` | `chrome.*` API mocks for Vitest (per `technical/tech-stack.md`; used by FE-23 storage/auth tests) |
| `@playwright/test` | `^1.42.0` | E2E smoke suite runner (FE-32; test-only) |
| `msw` | `^2.2.0` | Mock backend handlers for FE-32 mock mode (test-only) |
| `rollup-plugin-visualizer` | `^5.12.0` | Bundle analysis report for FE-24 packaging audit (build tooling only) |

## Local reading resilience update (2026-12-06)

Bundled dependencies: `idb` for transactional IndexedDB, `i18next`/`react-i18next` for vi/en, `remark-math`/`rehype-katex`/`katex` for local mathematical Markdown. `fake-indexeddb` is test-only. Exact versions are pinned in package.json/package-lock.json. No CDN runtime scripts or font downloads.
