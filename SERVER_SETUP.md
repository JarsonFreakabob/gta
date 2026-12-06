# Direct multiplayer and PC-hosted streaming (V20)

The public server is https://72.80.69.98:19191. Players do not need Tailscale or Google sign-in for this source. Multiplayer and server-streamed assets use separate passwords.

## Router and services

| Public port | Protocol | Destination | Purpose |
| --- | --- | --- | --- |
| 19191 | TCP | 192.168.1.156:19191 | HTTPS asset streaming and secure WebSocket multiplayer |
| 80 | TCP | 192.168.1.156:80 | HTTPS certificate issuance and renewal only |

No UDP forwarding is needed for this application. Preserve the server's Ethernet LAN address, 192.168.1.156. Tailscale can remain installed for administration; gameplay uses the direct public endpoint.

Nginx routes /relay to 127.0.0.1:8012 and /assets/v1/ to 127.0.0.1:8015. These backend ports are not router forwards. /health checks Nginx only. The existing Google OAuth service on 8014 is separate.

## Play without a full download

On GitHub Pages, expand **Stream from server**, enter the server password, connect, then use Play. The game executes on the player's device. Requested file chunks download during play; no full installation is required up front. Local-folder loading also remains available.

The source is /srv/gta-assets/playgta5.com, copied from D:\GrandV-assets\mirror\playgta5.com. The service cannot serve arbitrary disk paths. It uses opaque file IDs and refuses symlinks and changed files. Browser sessions last six hours; reconnect with the password after expiry or a service restart. Passwords are not stored in browser storage. Disconnect invalidates the streaming session without deleting saves.

Chunks are at most 4 MiB, with the launcher's existing bounded memory cache and overlapping reads. The server allows eight simultaneous transfers. Brief 503 responses retry up to four times within the original 30-second request deadline. Upload bandwidth is shared across players; a 20-player relay limit does not guarantee enough upload bandwidth for twenty simultaneous game loads. This is file streaming, not remote GPU/video streaming.

### Loading preferences and device storage

For the supported engine build, **Faster loading** defaults on and prefetches up to 32 MiB of startup chunks using two background lanes with at most four underlying IO transfers. Actual load time remains dependent on the device and shared upload connection. Unsupported builds and local-folder mounts disable this feature and downloaded chunk caching.

**Keep downloaded chunks** defaults off and can be enabled independently. Its separate IndexedDB cache holds at most 1 GiB across server builds, evicting older chunks as needed. Cache identity includes the server, build and manifest content, so separate server logins can reuse valid chunks without sharing stale data between manifests. Expired connections must reconnect before cached data can be used. Passwords and tokens are not cache keys. Cache or quota failures fall back to streaming.

The launcher remembers loading choices across refresh and reconnect, and saves the current options before starting Play. Disabling downloaded caching stops disk reads and writes without deleting existing chunks. Close all game tabs, then use **Clear downloaded cache** to remove only these chunks. Saves, folder connections and preferences are untouched; do not use browser-wide site-data clearing to manage this cache. No complete local installation is required, and neither setting changes the separate multiplayer password or direct relay endpoint.

## Deployment and renewal

Service source: server-host/server.py and relay-server.py. Runtime paths: /home/john/.local/share/gta-assets and /home/john/.local/share/gta-relay. Each reads its own private-config.json containing its password under join_password, outside the public asset root. Changing the relay password does not change the streaming password. Never commit private-config.json, client.json, session tokens or certificate private keys.

Deployment templates are in server-host/deploy/. The assets unit is server-host/gta-assets.service. Nginx uses /etc/letsencrypt/live/gta-direct-ip/fullchain.pem and privkey.pem. Certbot is isolated in /opt/gta-certbot; the IP certificate uses the shortlived profile. gta-cert-renew.timer checks twice daily and the executable renewal-hooks/deploy/gta-nginx hook tests and reloads Nginx after renewal. Keep port80 forwarded so renewal can succeed.

Use systemctl status nginx gta-assets.service gta-relay-direct.service and systemctl list-timers gta-cert-renew.timer to check services. The old user gta-relay.service tunnel publisher must remain disabled after direct cutover, or it can overwrite relay.json. Do not disable the separate Google OAuth service when changing multiplayer.

If the public IP changes, update the trusted certificate, Nginx configuration, serverOrigin in server-auth.mjs, the exact relay allowlist, and relay.json, then republish Pages. If the LAN address changes, update both router forwards. Use authenticated download tests and a WSS password check to verify a deployment; TLS health alone is insufficient.

## Verification

Run node --test tests/*.test.mjs. Browser tests are tests/drive-browser-smoke.cjs (set PLAYWRIGHT_MODULE; set ASSET_SOURCE=server for server mode). Run python -m unittest discover -s server-host -v with its requirements installed. The service's file-isolation tests must also pass on Linux before activation.

Run node tests/startup-loading-browser.cjs with PLAYWRIGHT_MODULE set to verify the real browser cache, eviction, expiry, clearing, storage-failure fallback and bounded prefetch. Set GTA_IO_WORKER to the local b/8b0b5899ed/io_worker.js file to additionally exercise the patched game worker. Game assets are not part of the repository. These checks establish transport behavior, not a promised full-game loading-time reduction.

To prepare compressed engines after an asset update, run `prepare_engines.py /srv/gta-assets/playgta5.com` with the asset service's Python environment from the server-host directory. The command creates versioned gzip copies in /srv/gta-assets/.gta-packed. Full engine downloads can use these copies immediately. Byte-range requests and changed engines use the original files.
