# Mine

Mine is a responsive personal-finance MVP for bringing Ethiopian bank and mobile-money transactions into one searchable history. The web app uses React and Vite; a separate Express finance API provides email accounts and an owner console.

## Run locally

Use Node.js 20.19+ (or 22.12+) and PowerShell. For a fresh checkout, install both the frontend and API dependencies:

```powershell
Set-Location "$HOME\Desktop\Mine"
npm.cmd install
npm.cmd --prefix Backend install
```

Email verification needs an SMTP sender. To test with Gmail:

1. Enable 2-Step Verification on the Gmail account you want Mine to send email from.
2. Create an App Password at [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords). Use that generated password here without spaces, not your normal Gmail password. Never share or commit it.
3. In a PowerShell terminal, configure the sender and start the API:

```powershell
Set-Location "$HOME\Desktop\Mine"
$env:SMTP_HOST = "smtp.gmail.com"
$env:SMTP_PORT = "587"
$env:SMTP_USER = "your-address@gmail.com"
$env:SMTP_PASSWORD = "your-16-character-app-password"
$env:SMTP_FROM = "Mine <$env:SMTP_USER>"
$env:APP_BASE_URL = "http://localhost:5173"
npm.cmd run finance:server
```

In a second PowerShell terminal, start the web app:

```powershell
Set-Location "$HOME\Desktop\Mine"
npm.cmd run dev
```

Open [http://localhost:5173](http://localhost:5173), choose **Sign up**, and enter the Gmail address where you want to receive the verification email. The Gmail account in `SMTP_USER` is the sender; it can also be the sign-up recipient. Check Inbox and Spam, follow the verification link, then sign in. Use a password with at least 12 characters. The finance API listens on port `1081`; Vite proxies `/api` requests to it.

### Google sign-in

Google sign-in is available in the browser/PWA while email/password remains available. Set up the OAuth consent screen in the [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create a **Web application** OAuth client, and add `http://localhost:5173` under **Authorized JavaScript origins**. If the consent screen is in Testing, add the Gmail addresses that will test sign-in as test users. Configure the same client ID for both frontend and API. In the Vite terminal, set:

```powershell
$env:VITE_GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
npm.cmd run dev
```

In the API terminal, set:

```powershell
$env:GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
npm.cmd run finance:server
```

For production, add the deployed HTTPS origin to the Google OAuth client's authorized origins and set `VITE_GOOGLE_CLIENT_ID` for the frontend build and `GOOGLE_CLIENT_ID` for the API. Google verifies the ID token on the server; Mine never asks for or stores a Google password. A verified Google address can link to an existing Mine account with the same email. Native Android Google sign-in is not enabled in this version.

The owner console is optional for trying sign-up. To enable it, configure `OWNER_EMAIL` and `OWNER_PASSWORD` in the API terminal before starting the server. That address becomes the owner account, so sign in with it rather than signing it up again. For a production deployment, set `APP_BASE_URL` to the deployed HTTPS origin and use production SMTP credentials.

To install Mine on a phone, deploy it to an HTTPS website first, then open that URL on the device: in Android Chrome choose **Install app**; on iPhone/iPad Safari choose **Share → Add to Home Screen**. `localhost` is only reachable on the computer running the development server. Android inbox scanning additionally requires the native Android build and explicit SMS permission; iPhone does not allow general SMS inbox access.

Run `npm.cmd run build` for a production bundle, `npm.cmd run lint` for ESLint, and `npm.cmd --prefix Backend test` for API tests.

## Email verification and password recovery

Sign-up requires email verification, and password recovery sends a one-time reset link. Configure SMTP before starting the API; without it, sign-up and password-reset requests return an explicit configuration error.

For providers other than Gmail, set these variables in the same PowerShell window used to start the API (keep credentials secret and do not commit them):

```powershell
$env:SMTP_HOST = "smtp.your-provider.example"
$env:SMTP_PORT = "587"
$env:SMTP_USER = "your-smtp-user"
$env:SMTP_PASSWORD = "your-smtp-password"
$env:SMTP_FROM = "Mine <no-reply@example.com>"
$env:APP_BASE_URL = "http://localhost:5173"
npm.cmd run finance:server
```

Port `587` uses STARTTLS; use `465` for implicit TLS. `SMTP_USER` and `SMTP_PASSWORD` are optional for SMTP providers that do not require authentication. Set `APP_BASE_URL` to the deployed HTTPS origin in production so links open the right site. Verification links expire after 24 hours and password-reset links after one hour. The email account matching `OWNER_EMAIL` and `OWNER_PASSWORD` is the owner account.

## Install Mine on a phone or tablet

The web app remains installable on iPhone/iPad and supports manual SMS paste/file import on every platform.

- Android: use the native companion below for inbox scanning, or open Mine in Chrome and choose **Install app** for the PWA version.
- iPhone/iPad: open Mine in Safari, tap **Share**, then **Add to Home Screen**. iOS does not provide general SMS inbox access, so use manual import.

### Build the Android companion

Install Android Studio and its Android SDK, and configure JDK 21 (the same JDK used by Android Studio's bundled runtime is suitable). Then run:

```powershell
npm.cmd install
$env:VITE_API_BASE_URL = "https://api.example.com"
npm.cmd run android:sync
npm.cmd run android:open
```

Replace the API URL with your HTTPS API origin. For cookie-based sign-in, set `server.hostname` in `capacitor.config.json` to your deployed web hostname (for example `mine.example.com`) before syncing; host the API on that same site (for example `api.mine.example.com`). Configure backend `CLIENT_ORIGIN` as a comma-separated allowlist containing `https://mine.example.com` and your web app origin. This keeps the app and API same-site while the API base URL can still target its own subdomain.

Build and run the app on a device from Android Studio. Mine asks for SMS permission only after the user taps **Scan inbox**. Android reads inbox messages locally, filters for CBE (`CBE`), Telebirr (`127`), Bank of Abyssinia (`BOA`), and recognizable provider names plus transaction terms, then passes candidates to the local parser. Message bodies are not sent to the API. Permission denial leaves paste and file import available.

`READ_SMS` is a restricted Android permission for app-store distribution. The native integration is intended for private/internal testing until the app's use case is approved under the store's current SMS policy. Do not publish a build with SMS access without reviewing those requirements.

## Features

- Dark graphite interface inspired by the attached wallet and calendar references.
- Calculated dashboard, transaction history, search, people profiles, calendar, and analytics.
- Paste an SMS, import `.txt`/`.csv` exports, or scan supported sender messages on Android. CBE, Telebirr, Bank of Abyssinia, and Dashen are detected; other formats use the generic parser.
- Account cards show provider, saved account/holder names, a masked account number, and the latest SMS-confirmed balance. When adding account details, Mine discards the full number and only saves its last four digits.
- Google sign-in (when configured) and email/password sign-up and sign-in; passwords are stored as salted scrypt hashes. Use a password with at least 12 characters.
- Owner console for reviewing up to 50 recent users, managing access, resolving redacted reports, and viewing opted-in usage metrics and account summaries.

## Owner access and data scope

The account matching `OWNER_EMAIL` is created/promoted as the owner when both owner environment variables are set. No owner role can be selected during public sign-up. The owner console can manage account access and reports. Each user can separately opt in to sharing:

- Usage counts: last active time, pages visited, and number of successful imports.
- Account summaries: provider, user-chosen account label, last four digits, and latest SMS-confirmed balance.

Both options are off by default. Users can turn them off in Settings; doing so removes the related usage data or account summaries from the server. **SMS messages, transaction history, account-holder names, and full account numbers are never uploaded.** Account summaries are visible to the owner only while the user has opted in. Parser reports send only the user's written description; phone numbers and email addresses are redacted. API error logs contain request method, path, and timestamp, not request bodies.

The finance API listens on port `1081`; the frontend and owner console run on port `5173` in development. The owner console is available in the app after signing in with the configured owner email; it does not use a separate port. The API stores user email addresses and password hashes in `Backend/data/mine-users.json`, holds sessions in memory, and uses an HttpOnly, SameSite cookie. The data directory is git-ignored. Configure HTTPS and production secrets before exposing the API publicly.

The JSON-file storage and in-memory sessions are for local development and a small MVP, not a production multi-instance deployment. Before onboarding real users (including a group of 50), move user, consent, usage, and report data to a managed database; use a persistent shared session store, an SMTP provider, backups, HTTPS, and production rate limiting. The current backend is not configured for those production safeguards.

Transaction records and original SMS are stored in browser `localStorage` and are **not encrypted at rest**. Account numbers entered on the account-details form are masked before storage. Do not use shared devices for sensitive records. The Android companion requires explicit inbox permission and processes matching messages locally; iOS and browser builds use manual import. Never enter banking passwords or PINs.

Sample transactions are clearly labeled demo data and are removed after the first successful real import.
