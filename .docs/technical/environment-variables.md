# Environment Variables — ReadHead-FE

## Configuration Overview
ReadHead-FE utilizes Vite environment variables prefixed with `VITE_`.
Different environments are managed via `.env.development`, `.env.production`, and `.env.test`.

## Variable Specifications

| Variable Name | Required | Default Value | Description |
|---|---|---|---|
| `VITE_API_BASE_URL` | Yes | `http://localhost:8000` | Base URL of ReadHead-BE API |
| `VITE_AI_STREAM_ENDPOINT` | Yes | `/api/v1/ai/stream` | Path to SSE streaming endpoint |
| `VITE_APP_ENV` | Yes | `development` | Target environment (`development`, `staging`, `production`) |
| `VITE_ENABLE_ANALYTICS` | No | `false` | Enable anonymized operational error telemetry (FE-31; MVP records to a local ring buffer — no BE ingestion endpoint exists) |
| `VITE_DOCS_URL` | No | `http://localhost:5173/docs` | URL for external help static documentation |
| `VITE_WEB_PORTAL_URL` | No | `http://localhost:5173` | Web Portal origin — target of the extension Popup's "Đi tới trang chủ" button, the onboarding Auth deep-link, and the token-handoff handshake (must match `externally_connectable.matches` in the extension manifest — FE Spec v2 §2.6) |
| `VITE_GOOGLE_OAUTH_CLIENT_ID`| No | `""` | Google OAuth2 client id for the **extension identity** flow (`chrome.identity.launchWebAuthFlow` — redirect origin `<extension-id>.chromiumapp.org`). **Must be a different Google OAuth client than the web portal's** (different redirect origins) |
| `VITE_GOOGLE_OAUTH_WEB_CLIENT_ID` | No | `""` | Google OAuth2 client id for the **web portal** (`/login` "Continue with Google" — web redirect origin). Distinct from the extension identity client id above |
| `VITE_GITHUB_OAUTH_CLIENT_ID`| No | `""` | GitHub OAuth2 client id for web portal |
| `VITE_GITHUB_OAUTH_EXTENSION_CLIENT_ID` | No | `""` | GitHub OAuth2 client id for the **extension** flow (`chrome.identity.launchWebAuthFlow` — redirect origin `https://<extension-id>.chromiumapp.org/`, per `technical/auth-flow.md` §5; GitHub uses no `select_account`, only `allow_signup=true`). Distinct from the web-portal GitHub client above (different redirect origins) |
| `E2E_BASE_URL` | No | `http://localhost:5173` | Playwright E2E base URL for the web bundle (FE-32; test-only — not a `VITE_` build variable) |
| `E2E_BACKEND_URL` | No | `""` | Backend target for the E2E suite (`mock` \| `staging`; FE-32) |

## Production Constraints
- Never bake private backend API keys or master credentials into `VITE_` environment variables.
- All `VITE_` variables are inlined into client JS bundles during build time and are publicly inspectable.

## Per-environment builds (K4, 2026-12-16)
- The API and portal origins are inlined at build time — into the bundles **and** into the extension manifest (`externally_connectable`, token-handoff page). Each target therefore gets its own build from its own `.env.<mode>` file.
- `npm run build:staging` / `npm run build:prod` (extension) and `npm run build:web:staging` / `npm run build:web:prod` (portal) first run `scripts/check-build-env.mjs <mode>`, which loads the same files Vite does and **refuses the build** unless `VITE_API_BASE_URL` and `VITE_WEB_PORTAL_URL` are set to real http(s) origins (not localhost). Plain `npm run build` keeps the local-development behaviour.
- Tests do not read any `.env`: `vitest.config.ts` pins fixed, non-secret values for every `VITE_*` variable the code reads (override per test with `vi.stubEnv`).


## Extension integration baseline (2026-12-05)

- `VITE_API_BASE_URL` is the backend origin, without `/api/v1`; append the API prefix once. `VITE_AI_STREAM_ENDPOINT` already contains it. Match extension backend host permission/connect policy to the build target.
- Backend `CORS_ORIGINS` must admit the extension origin. This is server runtime configuration, not a `VITE_` secret or a field in an API request.
- Email verification/reset links are generated from backend `APP_BASE_URL` and target `/verify-email?token=...` / `/reset-password?token=...`. A usable callback page/bridge is still required for an extension-only delivery; `VITE_DOCS_URL` does not configure it.
- The current backend checks Google ID-token audience against a **single** `GOOGLE_CLIENT_ID` and exchanges GitHub codes using **one** `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` pair. The separate FE client IDs listed above describe intended client surfaces; they do not make the backend accept multiple audiences/client pairs. Align deployment/provider registration before enabling OAuth buttons.
- See [the extension contract](../api/extension-backend-contract.md) for current request/response shapes and integration dependencies.


## Basic extension identity mode (owner decision, 2026-12-05)

The current extension sends `X-User-ID` only. Set backend `ENVIRONMENT=development` and `DEV_USER_ID_AUTH_ENABLED=true` and create/reuse a user with `python -m app.cli.create_dev_user`. No frontend token/client-secret environment variable is needed. `.env.example` is supplied. Default backend origin is `http://localhost:8000`; public web/OAuth configuration above is not needed for the current local-only scope.


Backend activation update (2026-12-05): User-ID mode is the development default. No JWT secret is required in this mode, no Bearer fallback is allowed, and `/auth/*` is not registered. Legacy rollback requires flag false, a valid JWT secret and server restart.
