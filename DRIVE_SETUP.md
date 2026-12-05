# Google Drive game files (V19)

Use the complete extracted browser game, including b/, data/, and launcher pages. ZIPs, normal PC GTA installations, Google documents and Drive shortcuts are unsupported.

## Sign in and stream

1. Open the published launcher, expand **Load from a Google Drive link**, and paste your folder link, including any resourcekey.
2. Click **Sign in with Google & connect**, then **Continue with Google** on the 1660 server.
3. Sign in with an account that can read and download the files. The app is in testing mode, so the account must be an approved Google test user.
4. Wait for folder validation, then click **Play from Google Drive**.

Public sharing is unnecessary if your account has access. Players need no API key. Google requests read-only access to all Drive files accessible to the account, which is broader than the selected folder. The server limits each launcher connection to that folder and its discovered descendants. Files remain in Drive and are never modified.

Google tokens and the client secret stay on the server. The launcher stores a temporary folder connection token in IndexedDB, expiring within one hour. Reconnect after expiry, a server restart, or changing uploaded files. **Disconnect folder** removes the saved connection and invalidates its server token; it does not delete game saves or revoke the entire Google app grant. Revoke the app itself through your Google Account third-party connections settings.

Select GrandV-assets, its gta parent, or mirror/playgta5.com. Duplicate names in a directory are rejected.

## Local folder access

For Chromebook Files or Drive for desktop, make the folder **Available offline**, wait for downloads, then use **Choose game folder**. This route needs no Google sign-in through this site. Empty or unavailable provider files must finish downloading before playing.

## Loading and troubleshooting

The transport keeps a temporary 16 MiB range cache, combines nearby batch reads, shares duplicate requests, and overlaps two chunks per large read. Chunks are at most 4 MiB and each connection permits four active requests. Caches disappear when the service worker restarts. No full installation is cached and no full-game speedup is guaranteed.

- **Sign-in expired / 401:** return to the launcher and reconnect.
- **Google access blocked:** the account may need adding as a test user, or its administrator may restrict the app.
- **403 / 404:** check account access, download permission, folder link and resource key.
- **Server unavailable:** the 1660 machine, OAuth service and Tailscale Funnel must be online.
- **Local network access / sign-in exchange timeout:** on a device using Tailscale, the server can resolve to a private address. Chrome may require this site's Local network access permission. Check the site's permissions, then reconnect. Public clients outside the tailnet use the public Funnel endpoint.
- **429:** wait before reconnecting; Google quotas and server concurrency limits still apply.
- **Incorrect or incomplete range:** finish uploads and reconnect. Invalid bytes are rejected instead of downloading an entire archive as a fallback.

WebGPU, shared memory, memory64 and complete compatible assets remain required. Transport validation does not establish full gameplay or Chromebook performance.

## Deployment

GitHub Actions publishes the static files. It excludes oauth-server/, tests and legacy drive-config.json. No API-key deployment secret is required.

Server source is in oauth-server/. It runs on loopback port 8014 behind https://1660-super-pc.taila0c968.ts.net. Its OAuth callback is /oauth/callback and the fixed launcher return is https://jarsonfreakabob.github.io/gta/. Changing domains requires updating the server allowlist, frontend origin and Google OAuth configuration together.

Keep client.json outside the published artifact, owned by the service account with mode 0600. Install requirements.txt in a virtual environment and use the supplied service unit. Credentials and connection grants stay in process memory; restarting disconnects users. The service is separate from the multiplayer relay.

Validation: node --test tests/*.test.mjs; node tests/drive-browser-smoke.cjs with PLAYWRIGHT_MODULE configured; python -m unittest -v test_server from oauth-server/. Browser fixtures simulate Google authorization; live Drive checks are separate.
