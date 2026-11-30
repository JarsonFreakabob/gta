# Verification — 2026-11-30

- Seven Node unit tests passed: safe paths, repository-prefix rewriting, hosted-chunk removal, preservation of the local service worker, range/HEAD/416 behavior, batch ordering, and invalid/oversized batches.
- JavaScript syntax checks passed for the launcher and service worker.
- Microsoft Edge browser test passed at `/gta-local-pages/` on a plain static server that adds no isolation headers.
- Browser checks passed for page, worker and nested-worker isolation; a SharedArrayBuffer was available in nested workers.
- Local byte ranges, ordered batch reads, HEAD, missing-file 404 responses, streaming WebAssembly compilation and synchronous XHR in a worker all passed.
- Folder-handle persistence across reload/navigation and disconnect invalidation (HTTP 410) passed.
- The browser fixture includes the upstream service-worker cleanup call, verifying that the adapter neutralizes it.
- Desktop layout was visually inspected.

The browser test uses a real origin-private FileSystemDirectoryHandle returned by a substitute picker. The native OS folder dialog and permission-revocation prompt were not automated. No complete GTA asset set was available, so actual world rendering, gameplay and save restoration were not tested. No GitHub deployment was made; this ZIP is ready to upload.

Source repository inspected: `gudeakhil/playgta5v2`, commit `ea4812a9bc9027ffed644e73923783cf47dccc8a`. The published engine page and loader/I/O/GPU/runtime scripts were also inspected to verify path and batch compatibility.

Browser references:
- https://developer.chrome.com/docs/capabilities/web-apis/file-system-access
- https://developer.mozilla.org/en-US/docs/Web/API/FileSystemHandle/requestPermission
- https://chromium.googlesource.com/chromium/src/+/HEAD/docs/security/cross_origin_isolation.md
- https://github.com/gzuidhof/coi-serviceworker
