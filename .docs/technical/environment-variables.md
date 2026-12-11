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
| `VITE_GOOGLE_OAUTH_CLIENT_ID`| No | `""` | Google OAuth2 client id for the **extension identity** flow (`chrome.identity.launchWebAuthFlow` — redirect origin `<extension-id>.chromiumapp.org`). **Must be a different Google OAuth client than the web portal's** (different redirect origins) |
| `VITE_GOOGLE_OAUTH_WEB_CLIENT_ID` | No | `""` | Google OAuth2 client id for the **web portal** (`/login` "Continue with Google" — web redirect origin). Distinct from the extension identity client id above |
| `VITE_GITHUB_OAUTH_CLIENT_ID`| No | `""` | GitHub OAuth2 client id for web portal |
| `VITE_GITHUB_OAUTH_EXTENSION_CLIENT_ID` | No | `""` | GitHub OAuth2 client id for the **extension** flow (`chrome.identity.launchWebAuthFlow` — redirect origin `https://<extension-id>.chromiumapp.org/`, per `technical/auth-flow.md` §5; GitHub uses no `select_account`, only `allow_signup=true`). Distinct from the web-portal GitHub client above (different redirect origins) |
| `E2E_BASE_URL` | No | `http://localhost:5173` | Playwright E2E base URL for the web bundle (FE-32; test-only — not a `VITE_` build variable) |
| `E2E_BACKEND_URL` | No | `""` | Backend target for the E2E suite (`mock` \| `staging`; FE-32) |

## Production Constraints
- Never bake private backend API keys or master credentials into `VITE_` environment variables.
- All `VITE_` variables are inlined into client JS bundles during build time and are publicly inspectable.
