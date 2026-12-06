# Grand V: folder and server player for GitHub Pages — v22

This static website lets you choose this project's **extracted browser-game folder** or stream files from the game server as needed. Game assets are not included in this ZIP, uploaded to GitHub, or copied wholesale into browser storage. No local server is needed when using the published site.

## Stream from the PC (v20)

Use **Stream from server** and the existing server password to load requested game-file chunks from the 1660 PC. Multiplayer connects directly to wss://72.80.69.98:19191/relay. Players need neither Tailscale nor Google sign-in for this source. See [direct hosting setup](./SERVER_SETUP.md) for ports, certificates, streaming behavior and operational limits.

### Server loading options

**Faster loading** is on by default for the supported server build. It reads ahead up to 32 MiB of startup chunks with two background lanes and at most four underlying IO transfers. The engine keeps its existing bounded memory cache. No full game installation is required. Local folders and unsupported engine builds keep prefetch and downloaded chunk caching off.

**Keep downloaded chunks** is off by default. When enabled, a separate IndexedDB cache uses up to 1 GiB of device storage across cached server builds, removing older chunks as needed. It can be used independently of Faster loading. Chunks may be reused after refresh or a fresh server login only for the same server, build and manifest; passwords and session tokens are not part of the cache identity. A valid streaming connection is still required. Storage failures fall back to streaming.

Loading preferences survive launcher refreshes and reconnects, including choices made before connecting. Play saves the current choices for that game session. Turning caching off stops disk-cache reads and writes and keeps existing downloaded chunks. To remove them, close all game tabs and use **Clear downloaded cache**. This action leaves game saves, folder connections and loading preferences untouched. Avoid clearing all site data if you need your saves.

These options bound speculative downloads and allow repeat reads from device storage. Actual load time still depends on your device, connection and the server; no full-game speedup has been measured.

## Publish

1. Extract this ZIP.
2. Put its contents at the root of a GitHub repository. `index.html`, `sw.js`, `core.mjs`, `storage.mjs`, `folder.mjs`, `textures.mjs`, `app.mjs`, `style.css`, `.nojekyll`, and `__support/` must be together. Upload the extracted files, not the ZIP itself. Keep `.nojekyll` (including its leading dot).
3. Under **Settings → Pages**, choose **GitHub Actions**; the included workflow publishes main.
4. Open the resulting HTTPS Pages URL in current desktop Chrome or Edge. It reloads once to enable shared memory.
5. Click **Choose game folder**, select `GrandV-assets`, its parent `gta` folder, or `GrandV-assets/mirror/playgta5.com`, grant read access, and click **Play**.

Works at either `https://USERNAME.github.io/REPOSITORY/` or a root/custom-domain deployment. There is no npm install or build step. The `tests/` folder can be omitted when uploading.

## Newer GrandV-assets layout

Version 2 recognizes `index.html` as a redirect and reads the engine build from `game.html`. Play opens the existing `launcher.html`, where you choose Story or Sandbox. Root scripts, styling, branding, Story movies, shaders and workers remain inside the GitHub Pages repository path.

Your local folder can be selected at any of these levels:

- `gta/`
- `gta/GrandV-assets/`
- `gta/GrandV-assets/mirror/playgta5.com/`

Story builds additionally validate `loader.movie.js`, `game.movie.js` and `game.movie.wasm`. A missing optional native monitor-refresh helper is safely omitted; use the standard 30/60 FPS settings. Desktop disk-save backup, LAN certificate management, server-port changes and multiplayer relay hosting are unavailable. Existing browser save storage remains active; it may report that disk backups are unavailable. This adapter never writes back into the selected folder or sends save-backup requests to GitHub.

If files are streamed from Google Drive, keep the asset folder available offline to avoid long on-demand reads during play.

## Required local folder

```
playgta5.com/
  index.html
  b/<build-id>/
    loader.js
    io_worker.js
    wgpu_worker.js
    game.js
    game.wasm
    ...all other engine, shader and title assets...
  data/
    manifest.json
    ...all game data from every release part...
```

Use the browser asset snapshot from https://github.com/gudeakhil/playgta5v2 and extract every required release archive. A standard PC GTA V installation, a ZIP, the source repository alone, or a chunked Cloudflare export is not a complete compatible folder. Initial checks validate the layout and main engine files, not the integrity of the entire 21 GB dataset; use the source project's verifier for a full checksum check.

## How it works

The browser stores a read-only folder handle in IndexedDB. A service worker serves files under this website's `game/<session>/` routes, implements HTTP byte ranges and the game's batch endpoint, and adds the COOP/COEP headers required by shared WebAssembly memory. Only requested slices of large files are read. Runtime source responses adapt the engine's absolute asset URLs to the repository prefix without modifying your files. The bundled upstream support tools retain their controller and touch helpers.

The adapter forces the existing `noStore` transport flag (and the Play button sets `nocache=1`) to keep the upstream engine's disk cache disabled. The optional server chunk cache described above is separate and capped at 1 GiB. Local folder assets are never copied into it. Game saves still use the engine's browser storage. Do not clear site data if you need those saves. Moving to another domain changes the save-storage origin.

Folder access may need to be granted again after restarting the browser. Use **Reconnect folder** or choose it again. **Disconnect folder** removes this site's saved handle, not local files or game saves. Close the game before switching folders; old game URLs stop working when a new folder is selected.

## Requirements and limitations

- Desktop Chrome/Edge, HTTPS, service workers and IndexedDB. The local picker also requires File System Access; Drive links need an accessible shared folder and the site's configured Drive access.
- WebGPU, hardware acceleration, OffscreenCanvas and shared WebAssembly memory64. The launcher checks these before enabling Play.
- Firefox, Safari and mobile are not supported by this folder-picker implementation.
- Open the published site directly, not in an iframe or by double-clicking `index.html`.
- Browser security settings that block service workers or storage prevent local playback.
- This is a local transport adapter for the existing engine. It does not fix upstream renderer, mission, GPU, or memory problems.
- Files come from the selected local folder or explicitly connected Drive folder. Missing files return errors, with no unrelated asset-host fallback. The engine's CSP blocks third-party connections; Drive reads are made by the transport service worker.
- The launcher and transport were tested with a small browser fixture, including nested workers and shared memory. The actual newer launcher files also passed a browser fixture test. Full gameplay has not been verified.

## Test locally (development only)

From the parent directory run `python -m http.server 8000`, then open `http://localhost:8000/<folder-name>/`. Use localhost, not `file://`. Unit tests require Node.js: `node --test tests/core.test.mjs tests/folder.test.mjs tests/textures.test.mjs`. The browser smoke script in `tests/browser-smoke.js` is for Playwright CLI's `run-code`; it uses small temporary origin-private files, not GTA assets.

## Credits

Source game project: https://github.com/gudeakhil/playgta5v2

Files under `__support/` come from that repository. The launcher adds no game assets. This project is not affiliated with Rockstar Games or Take-Two; original assets remain the property of their respective owners.

## Texture fallback (v3)

The Texture compression selector defaults to **Auto**, which uses native BC when available and allows the existing local decoder when native BC is absent. **Local decoding · force fallback** passes `bcfallback=force`; **Native BC only** passes `bcfallback=off`. The selection is passed to the GrandV launcher, which retains its existing fallback warning/confirmation.

No new decoder is bundled. Your selected build must contain `bc_fallback.js`, `bc_decoder.wasm` and a GPU worker that uses them. Local decoding can use more RAM/GPU memory and load more slowly. Other requirements, including WebGPU and shared memory, remain mandatory.

V3 uses versioned script URLs and fresh service-worker network requests to avoid mixing old JavaScript with a newly deployed page. Publish the updated files to GitHub Pages; local edits alone do not update the live site.

## Lower-end devices and loading (v4)

The default Low-end preset uses 960 x 540 at 30 FPS with shadows disabled. Higher presets remain available. Auto texture mode keeps native BC when supported; forced software decoding generally costs more memory and CPU.

The local transport now reuses at most 256 directory/file handles, limits filesystem operations to four at a time, and opens each archive once per batch even when several ranges reference it. It still reads fresh file snapshots, checks the active mount and permission, and streams Blob ranges without copying entire archives into JavaScript memory. No asset cache duplicates the full installation. These changes reduce metadata work; they do not guarantee a particular MiB/s or FPS.

For the H: Google Drive folder, ensure assets are fully available offline. A fully local SSD copy avoids on-demand cloud downloads during gameplay. Select that copy in the launcher. Engine startup, shader compilation, CPU/GPU speed and texture decoding remain outside the transport's control.

Validation: 18 Node tests, Edge browser fixture covering nested workers, ranges, batches, synchronous worker XHR, reload and disconnect; actual GrandV build inspection passed. Full gameplay and device-specific load-time/FPS benchmarks were not performed.

## 8 GB Chromebook preset (v5)

The default Chromebook 8 GB preset uses 640x360 at 30 FPS, low-memory mode and explicit two-core worker sizing. It sets minimum texture, reflection, particle and grass quality, minimum population/model variety/LOD, a 200-unit draw distance, and disables shadows, SSAO, depth of field, motion blur, fog volumes and optional distant-light/flight-streaming effects. This trades visual quality and view distance for reduced resource demand. Native BC remains preferred with Auto; fallback remains available.

V4 already enabled the engine low-memory profile; V5 adds explicit graphics settings and reduces render-target pixel count by about 56% versus 960x540. This is not a 56% reduction in total RAM. The WebAssembly heap and core engine asset requirements are unchanged. No forced heap cap or premature loading-screen bypass is applied.

Select Chromebook 8 GB, keep texture mode Auto, and start from the local-folder launcher. Deploy all V5 files together to update the hosted site.

## Asset-reader crash candidate fix (v6)

The inspected build 8b0b5899ed used a stale shared-memory typed-array view after asynchronous file reads in its no-store reader. A test growing WebAssembly shared memory during the read reproduced a RangeError with the original function. V6 refreshes the view after every awaited block fetch; the same test then passes. The compatibility change is applied by the service worker while serving io_worker.js. Selected game files remain read-only.

This is a confirmed reader defect, but it is NOT confirmed as the cause of the Chromebook's pgReadData::Worker null-function crash. Engine binary sizes match the supplied GrandV inventory and clipmax.rpf matches the repository checksum. No binary function-call bypass or heap cap is applied.

Fatal game-crash messages now stop the loading percentage and display the error plus a Save diagnostics instruction. Bounded local engine diagnostics are enabled to expose IO errors on the next run. No remote upload is enabled.

Deploy all V6 files together. Close old game tabs, reopen the local-folder launcher, verify V6, and launch with the Chromebook preset and Auto textures. If it fails again, save diagnostics before reloading.

V7: On a data-file HTTP 416, reopen the path once using fresh directory/file handles and retry against the new snapshot. Persistent invalid ranges remain 416. IO failure diagnostics now report requested start/end, manifest size, and Content-Range (including provider file size). This is a bounded recovery and diagnostic change; the Chromebook cause is not confirmed. 24 Node tests pass; actual patched worker syntax and detailed 416 error verified. No Chromebook or fresh browser gameplay verification.

## Startup recovery (v8)

Service-worker registration/activation, WebGPU detection and reading the saved mount now show their own status and time out after 15 seconds. A remembered folder is shown with Reconnect instead of inspecting cloud-provider files during startup. Explicit folder discovery/validation has a 30-second timeout; a timed-out inspection cannot subsequently save its mount. The Disconnect control is available for remembered mounts. A standalone 20-second watchdog reports launcher module-load failures. No saves/site data are cleared.

29 Node tests passed, including regression reproductions for hanging startup promises, no automatic saved-folder inspection, and the independent script watchdog. App and service-worker syntax checks passed. No fresh Chromebook/full-browser verification. Publish all V8 files together; reconnect a saved folder after opening the launcher. This fixes launcher wait/recovery behavior, not the separate Google Drive zero-byte asset issue.

## Performance choices (v10)

All seven presets target 60 FPS; this is a cap/target, not a measured guarantee. Chromebook 360p remains the default. Additional choices include 25% and 50% of the window, 540p, efficient/balanced 720p, and 1080p. Window-based scaling uses native resolution so the engine honors scale; explicit resolutions use scale 1.

Advanced overrides: engine logical cores (auto/1/2/4/6/8), render size, texture quality, draw distance, population density, detail distance, shadows, post-processing, reflections, grass, and low-memory mode. Reset restores preset values. Core counts size worker pools and are clamped by the engine to detected logical cores; they are not OS CPU affinity. Fewer workers may save memory but can slow loading.

Preset options were checked against a saved copy of this GrandV build's actual graphics_settings.js, touch_art/cpu_settings.js, and launch_url.js. No desktop optimization mod or modified game archive is bundled. Full Chromebook FPS/memory measurements are still required.

## Private multiplayer (v10)
GitHub Pages stays the main host. Enable Private multiplayer, enter the room and join password, then choose Sandbox in the GrandV launcher. Both players need Tailscale access to johnpc.taila0c968.ts.net. Only that WSS relay is added to the game CSP; game assets remain local. Password is sent to the relay and held in the existing session-only game connection settings, never included in URLs or bundled into the website. Basic two-player pose synchronization only; no GTA Online or mission synchronization. The host PC must stay awake.

V11: persistent fatal-error overlay remains visible after loading UI is removed. Sandbox low-memory presets enable existing bchalf texture-decoder mode (native BC unaffected; bchalf=0 opt-out). This reduces fallback texture resolution, not an external downloaded mod. 33 tests pass and actual saved Story/Sandbox patched scripts parse. Blank-screen root cause remains unconfirmed without a fresh affected-run log. No full gameplay/browser visual verification.

V12: relay now publicly reachable via Tailscale Funnel; players do not need Tailscale. Server enforces one shared gta room and the host-configured password. Two-player maximum remains. HTTPS menu and two separate requested room names joining the same room verified. GitHub Pages remains the main game host. Windows sign-in startup entry persists. Host must stay awake.
