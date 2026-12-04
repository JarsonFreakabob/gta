# Google Drive game files

V15 supports the Chromebook Files app and direct shared-folder links. Use the complete **extracted browser game**, including `b/`, `data/`, and original launcher pages. ZIPs, normal GTA installations and Drive shortcuts are not compatible folders.

## Stream from a shared folder link

1. Use a folder already shared as **Anyone with the link → Viewer**, with downloads allowed. The app does not change sharing. For private folders, use the Files app instead.
2. Copy the full link, including any `resourcekey`. Nested folders/files must also be accessible. Preserve original names and structure and wait for uploads to finish.
3. Expand **Load from a Google Drive link**, paste the link, and click **Connect Google Drive**.
4. Wait for validation, then click **Play from Google Drive**.

**Players need no API key or sign-in.** This site supplies its own restricted browser key during deployment. Files stay on Drive; requested ranges stream through Google's API, without a proxy or full-installation cache.

Select `GrandV-assets`, its `gta` parent, or `mirror/playgta5.com`. Duplicate names in one directory are rejected because the game needs unambiguous paths. Google Workspace documents and shortcuts cannot serve as game assets.

Reopening the page shows a saved connection; click **Reconnect folder**. Changing/disconnecting a folder invalidates old game URLs. Browser game saves stay at the same origin and are not deleted by disconnecting.

## Chromebook Files app / Drive for desktop

1. Mark the game folder **Available offline** in Files and wait for every file to download.
2. Open this site in Chrome/Edge and click **Choose game folder**.
3. Select the folder, grant read access, then Play.

This route supports private folders and needs no Cloud setup. If the provider exposes empty files or cannot read requested bytes, wait for offline downloads, try a Downloads/USB copy, or use a shared link. The site cannot force a provider to finish downloading. [Google's offline-file instructions](https://support.google.com/chromebook/answer/2809731).

## Troubleshooting

### Loading performance

V17 reuses up to 16 MiB of downloaded ranges in memory (at most 128 entries), shares concurrent duplicate reads, and combines nearby batch ranges when their gap is at most 16 KiB and the total request is at most 4 MiB. Batches download up to four pieces concurrently; the Drive reader limits active media requests to four per mount. Returned bytes keep the original request order.

The cache is temporary and does not use device storage. Reconnect after changing uploaded files; each connection uses a new cache, and service-worker restarts discard it. A cold load still downloads the required assets. These changes reduce repeated requests and serial waiting; no full-game loading-time benchmark is claimed, and Google network blocks still apply.

V18 also overlaps two chunks per large read, each at most 4 MiB, while retaining the four-request limit per mount. Streams validate the first chunk before exposing response headers; lookahead starts on subsequent body demand. Cancellation stops scheduling new chunks, but already-started requests may finish and populate the bounded cache. This avoids serial request waits when Drive can serve overlapping requests. It does not override Google throttling or network blocks, and an actual Drive throughput improvement has not been measured.

- **Browser could not read Google Drive's response:** a live test received Google's HTTP 403 automated-query block without CORS headers. The browser cannot read that page, so this can look like a connection failure. Wait before retrying; if using a VPN, check Google access without it. The same symptom can also come from a network or browser filter. A new API key does not fix a network-level Google block. Offline Files access avoids streaming requests during play.

- **403 / permission denied:** confirm sharing and downloads are allowed. The site owner should check API restrictions or quota. Google can also apply download limits.
- **404 / missing file:** verify the link/resource key and that all release parts were extracted/uploaded completely.
- **429 / quota:** wait and reconnect or use offline Files access. There is no automatic large-download retry loop.
- **Range ignored / size changed / short response:** reconnect after uploading finishes and verify file sizes. Incorrect bytes are rejected rather than downloading an entire archive as a fallback.
- **Drive access not configured:** the owner must configure the deployment secret below. Players can still use the local picker.
- **Timeout / slow startup:** check the connection and wait for uploads to finish. Cloud latency and quotas can make streaming slower than offline files.

WebGPU, shared memory, memory64 and complete assets remain required. Drive support does not guarantee FPS or resolve upstream engine crashes. Transport tests do not establish full-game compatibility on a physical Chromebook.

## Site owner configuration

The `.github/workflows/pages.yml` workflow publishes the static site, generating `drive-config.json` only inside the Pages artifact from repository Actions secret **GTA_DRIVE_API_KEY**. The source repository does not contain the key; `.gitignore` excludes a local development copy. The browser receives this public browser key, so it must have application and API restrictions.

Enable Google Drive API and create a dedicated key restricted to **Google Drive API** and website referrer **https://jarsonfreakabob.github.io/** (enter `https://jarsonfreakabob.github.io/*` in Cloud Console). This key does not authorize private Drive files. Do not use an OAuth secret, service account, password or access token.

Set the repository secret, set **Settings → Pages → Source** to **GitHub Actions**, and run **Deploy Pages**. Rotating the secret and redeploying updates access; players should reconnect afterward. For another deployment, update the referrer restriction. Local development can create an ignored `drive-config.json` with `{"apiKey":"YOUR_BROWSER_KEY"}` and an explicitly allowed localhost referrer.

Run `node --test tests/*.test.mjs`. Optional `node tests/drive-browser-smoke.cjs` needs Playwright and Edge (or `PLAYWRIGHT_MODULE` / `BROWSER_EXECUTABLE`). It mocks only the Drive API boundary and checks real service-worker routing, isolation, ranges/batches/HEAD, workers, streaming WASM, synchronous XHR, reload, worker restart, reconnect/disconnect and ignored-range rejection. GPU capability detection is stubbed for this transport fixture.

References: [public-folder searches](https://developers.google.com/workspace/drive/api/guides/search-files), [binary downloads/ranges](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [resource keys](https://developers.google.com/workspace/drive/api/guides/resource-keys).
