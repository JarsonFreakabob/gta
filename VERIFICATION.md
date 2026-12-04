# Version 2 verification — 2026-11-30

## Streaming performance (v17)

57 Node tests pass. New tests exercise grouped byte reads, concurrent duplicate requests, cache reuse across file handles, byte/entry eviction, file/mount isolation, failure recovery and bounded concurrency. The adapter fixture combines two nearby reads into one request and performs a repeated subrange read with no extra download. This is a request-count proof, not a real-game loading-time measurement. Google previously returned an automated-query network block; these changes do not bypass or clear it.

The Edge local and mock-Drive browser fixtures pass, including SW restart/reconnect/disconnect and rejection of an ignored range on an uncached file. Media requests fell from 33 to 23 in this fixture. Independent review found no material issues; syntax and diff checks pass.

## Drive availability follow-up (v16)

The live launcher connected successfully once, but repeated real Drive checks subsequently returned Google's HTTP 403 HTML automated-query block, without Access-Control-Allow-Origin. A fresh browser test reproduced the unreadable response. Drive streaming is therefore not confirmed reliable on this network. V16 improves the error guidance; it does not remove Google's block. Full gameplay remains unverified.

## Drive browser compatibility (v15)

- Live-browser investigation confirmed a valid HTTP 206 with a correct wire Content-Range, while Google excludes that header from Access-Control-Expose-Headers and browser JavaScript receives null.
- CORS responses now accept an unavailable Content-Range only after checking 206 and exact bounded byte counts/Content-Length. Readable mismatched ranges, ignored ranges and truncated bodies still fail. A regression reproduced the failure before the fix; 51 Node tests and both browser transport fixtures pass.
- Versioned module URLs were advanced together to refresh the page and service-worker code.

## Google Drive source (v14) — 2026-12-04

- 50 Node tests pass, including lazy Drive metadata, resource keys, range validation, bounded streaming, remote batches, saved Drive reconnection and site-key configuration.
- Edge transport fixtures pass for local files and mocked Drive API responses through the actual service worker: isolation, nested workers, range/batch/HEAD, missing files, streaming WASM, synchronous worker XHR, reload, service-worker restart, reconnect, disconnect and ignored-range rejection. GPU detection is stubbed for fixtures; this is not a graphics benchmark.
- Read-only API validation of the supplied real Drive folder resolves GrandV-assets/mirror/playgta5.com, build 8b0b5899ed and launcher.html. Required engine/WASM headers, manifest archive size and first/last archive bytes pass. This API check alone does not prove browser CORS or full gameplay.
- Players enter only a shared folder link. A dedicated Drive-only browser key restricted to the Pages origin is injected into the Pages artifact from a repository Actions secret; the key is not committed. Offline Files access remains available for private folders.
- No full gameplay or physical Chromebook performance verification is claimed.

- 12 Node tests cover legacy/new folder recognition, selecting the gta parent, required Story runtime files, scoped root assets, media MIME types, save filesystem preservation, service-worker survival, ranges, HEAD and batch reads.
- Read-only inspection against the actual H: drive installation resolved GrandV-assets/mirror/playgta5.com, game.html, launcher.html, build 8b0b5899ed and the Story runtime. Only required metadata/source files and four-byte WASM headers were read; this was not a full integrity scan.
- A browser fixture copied 105 launcher/runtime/support files from that installation into temporary browser storage. The original GrandV launcher loaded with shared memory enabled, its Start button enabled and no uncaught page errors. All 28 game-page script/style requests succeeded, including root-level resources. Story WASM range plumbing returned 206 and its expected signature. The test uses a tiny substitute WASM module; it does not execute the full GTA engine.
- The original transport smoke test still passes: page/worker/nested-worker isolation, range/batch/HEAD reads, missing-file behavior, streaming WASM, synchronous worker XHR, reload, remembered handles and disconnection.
- The original GrandV launcher was visually inspected in the browser.
- Desktop-only save-backup and LAN APIs return local 501 responses; save filesystem/IndexedDB keys are preserved and no backup request is sent to GitHub.
- The native OS picker could not be automated because the browser automation environment intercepts File System Access dialogs. Tests use genuine origin-private directory handles instead. Full gameplay and actual save restoration were not exercised.

The package contains the website adapter and support tools, not GTA assets. No GitHub deployment or commit was made.

## Version 3 fallback verification

- All 15 unit tests pass, including no-BC Auto, forced local decoding, hardware-only blocking and missing-decoder blocking.
- Read-only inspection of the actual GrandV-assets folder reports `bcFallback: true`.
- Browser test with a simulated WebGPU adapter lacking BC passes: local decoding enables Play, hardware-only disables it, and the outgoing URL includes `bcfallback=force`. Existing worker/isolation/range/batch tests pass in the same run.
- This verifies selection and transport, not visual quality/performance of the existing decoder on actual non-BC GPU hardware.


V4: 18 Node tests passed. Added bounded handle-cache/concurrency and batch archive-reuse tests. Twenty simulated reads performed one directory lookup and one file-handle lookup, with fresh snapshots on all twenty reads. Edge browser smoke passed all checks, including stale mount HTTP 410 after disconnect. Actual GrandV build 8b0b5899ed inspection passed. No measured real-game speedup claim.

Progress investigation: wgpu_worker.js reports 76% at first frame; game.html interpolates world data across 72-98%. 89% is not a fixed stage. Renderer waits for pipeline compilation before world-ready. These pauses have not been reproduced in a full gameplay run.

V5: 19 Node tests passed. Actual GrandV graphics_settings.js accepts all preset values; launch_url.js compact/expand roundtrip retains every value; shadows resolve to -1 and farclip to 200. Browser launch was blocked by tool policy. Chromebook memory usage and full gameplay were not measured; the 89% pause is not verified fixed.

V6: 22 Node tests passed. Original actual no-store reader reproduced RangeError when shared memory grew during await; patched reader copied all four expected bytes into newly grown memory. Crash-listener test confirms timer stops, first error survives later errors and diagnostics enable. Patched actual io_worker.js and all inline JS/module scripts in actual game.html/game.movie.html parsed successfully. No full gameplay or Chromebook verification; prior browser launch was policy-blocked, so no fresh browser smoke claim.

V7: On a data-file HTTP 416, reopen the path once using fresh directory/file handles and retry against the new snapshot. Persistent invalid ranges remain 416. IO failure diagnostics now report requested start/end, manifest size, and Content-Range (including provider file size). This is a bounded recovery and diagnostic change; the Chromebook cause is not confirmed. 24 Node tests pass; actual patched worker syntax and detailed 416 error verified. No Chromebook or fresh browser gameplay verification.

## Startup recovery (v8)

Service-worker registration/activation, WebGPU detection and reading the saved mount now show their own status and time out after 15 seconds. A remembered folder is shown with Reconnect instead of inspecting cloud-provider files during startup. Explicit folder discovery/validation has a 30-second timeout; a timed-out inspection cannot subsequently save its mount. The Disconnect control is available for remembered mounts. A standalone 20-second watchdog reports launcher module-load failures. No saves/site data are cleared.

29 Node tests passed, including regression reproductions for hanging startup promises, no automatic saved-folder inspection, and the independent script watchdog. App and service-worker syntax checks passed. No fresh Chromebook/full-browser verification. Publish all V8 files together; reconnect a saved folder after opening the launcher. This fixes launcher wait/recovery behavior, not the separate Google Drive zero-byte asset issue.

V9: prelaunch script.rpf manifest-size comparison and first/last 4 KiB reads, using two fresh file snapshots. Actual folder inspection could not locate the previously used H:/My Drive/gta asset root in this run; 29 existing tests passed. Chromebook comparison still required. This detects inaccessible bytes, not a proven Drive root cause.

V10: 32 website tests passed; three relay integration tests passed (authentication, two players, pose exchange, capacity, build mismatch, invalid/oversized packets, disconnect). Seven presets validated against saved actual engine settings. No measured FPS improvement or browser multiplayer gameplay test. Tailscale installed and node connected; Serve and background launch were blocked by automatic approval review, so endpoint is not confirmed live. Windows sign-in startup entry installed. H: and E: absent so those copies were not updated.

V11: persistent fatal-error overlay remains visible after loading UI is removed. Sandbox low-memory presets enable existing bchalf texture-decoder mode (native BC unaffected; bchalf=0 opt-out). This reduces fallback texture resolution, not an external downloaded mod. 33 tests pass and actual saved Story/Sandbox patched scripts parse. Blank-screen root cause remains unconfirmed without a fresh affected-run log. No full gameplay/browser visual verification.

V13: Cloudflare Quick Tunnel runner published two successive relay addresses to GitHub. Live Pages relay.json matches the active tunnel. WSS two-player joins and pose forwarding passed using Cloudflare DNS; default host DNS returned NXDOMAIN for the newly created name. 35 website tests and four updater tests passed. Old Tailscale Funnel disabled. Quick Tunnel address changes and Pages deployment delays remain; reconnect after restart.

V18: 59 Node tests passed, including a regression that observed only one active chunk before the patch and two afterward, ordered assembly, bounded lookahead, early lookahead rejection and cancellation during a pending read. Edge service-worker transport fixture passed all local/Drive checks with no page errors. Independent review found no material defects. A real-folder benchmark failed before media download; a separate live browser request failed CORS and the raw endpoint returned HTTP 403 without Allow-Origin. Sustained Drive throughput and full-game loading time remain unmeasured.
