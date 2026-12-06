# Faster Loading Design

Approved by user: add faster loading with prefetching and optional caching to deployed Pages. Existing local-folder loading, direct multiplayer and separate passwords stay working.

Faster loading is enabled by default for server mounts, disabled for local mounts. The user can turn it off. Optional Keep downloaded chunks is off by default, uses up to 1 GiB of IndexedDB and has a Clear downloaded cache action isolated from saves/mounts. UI explains cache uses device storage and no full game installation is required.

Keep the upstream OPFS store disabled: its append-only growth and 32-lane prefetch do not fit this transport. Instead inject a scoped compatibility helper into the known build's io_worker.js memory-block path. Existing 256 KiB blocks and 48 MiB engine memory cache stay intact. Prefetch recorded bootset ranges in order, at most 32 MiB of unique blocks and two lanes, low priority, at most four underlying IO transfers. Demand bytes and failures retain existing semantics. Missing/malformed bootset, IndexedDB failures or quota problems never prevent gameplay. No prefetch when disabled/local; cache can work independently.

Disk cache namespace: deployment database, fixed server source + build + manifest content digest, no passwords/tokens. LRU cap across all namespaces 1 GiB, exact validated byte lengths, disabled means no disk reads/writes; clear removes only this cache. Check connection expiry before persistent cached reads. Cache survives reloads and separate server logins, but different manifests cannot reuse blocks.

The mount record stores loading flags when Play is pressed, before navigation. SW passes flags only for server mounts and known engine build, along with stable namespace and session expiry. Settings survive launcher reload without changing a mount ID during active playback. Version V22.

Validate Node behavior tests, actual browser IndexedDB/cache/prefetch fixture, existing local/server browser smoke, patched actual worker syntax and live Pages connection. Report actual evidence, not an unmeasured full-game speedup.
