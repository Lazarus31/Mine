# Mine API deployment

The API needs a PostgreSQL database and a hosting service that provides HTTPS. The app refuses to start in production without `DATABASE_URL`, so account data cannot silently fall back to the temporary container filesystem.

## Required service settings

- Build from the `Backend` folder with `npm ci --omit=dev`.
- Start with `npm run start:finance`. The server binds to `0.0.0.0` and the host-provided `PORT`.
- Set `NODE_ENV=production`, `DATABASE_URL`, and `DATABASE_SSL=require` (the driver validates the database certificate).
- Set Capacitor's `server.hostname` to the deployed web app hostname (for example, `mine.example.com`) before syncing the Android project. Host the API on the same site, such as `api.mine.example.com`, and set `CLIENT_ORIGIN` to the exact web app origin `https://mine.example.com`. If you keep Capacitor's default `https://localhost` origin, add that exact origin instead; the API request then crosses sites and Android WebView cookie behavior may block sign-in.
- Set `APP_BASE_URL` to the HTTPS web app URL used in verification and password-reset emails.
- Set `OWNER_EMAIL` and a unique `OWNER_PASSWORD`. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` to enable account registration and recovery.
- Use one API instance. This first PostgreSQL migration persists the existing app state as one JSONB record to preserve existing behavior; the single record is serialized on writes and is not intended for multi-instance scaling or high write volume. A future scale-up should normalize users, reports, and sessions into separate tables.
- Keep database credentials and mail credentials in the host's secret settings. Do not commit a populated `.env` file.

The host assigns the API's public HTTPS address after the service is created. Copy that address into the frontend build variable `VITE_API_BASE_URL`, then run `npm run android:sync` and rebuild the Android APK. HTTPS is provided by the host's TLS endpoint; do not use a local IP or HTTP URL in a release build. Verify cookie sign-in on the actual Android phone before relying on the native app: production cookies use `SameSite=None; Secure`, and Android WebView third-party-cookie handling depends on the app and API origins.

The first service startup creates the `mine_app_state` table. The Docker image intentionally excludes the ignored `Backend/data` directory, so it will not import a developer's local account file automatically. If you have existing accounts, migrate that file privately before switching clients to the hosted API; do not commit it or bake it into the image. Preserve a private backup during migration.
