# Direct PC Hosting Implementation Plan

> For agentic workers: use superpowers:subagent-driven-development to implement tasks with focused tests and review.

Goal: direct password-protected multiplayer and optional asset streaming from the1660PC.
Architecture: Nginx TLS19191 -> relay8012 and assetAPI8015; certificate validation80; Pages selects server source with existing range adapter.
Tech stack: Python aiohttp, native browser modules/serviceworker, Nginx, Certbot, systemd.
Spec: docs/superpowers/specs/2026-12-05-direct-hosting-design.md

Global constraints: fixed public origin https://72.80.69.98:19191; Pages origin https://jarsonfreakabob.github.io; existing join password; gamefiles only /srv/gta-assets/playgta5.com; no credentials in Git; no Tailscale/Cloudflare game traffic after cutover; retain Google/local modes.
Review focus: traversal/symlinks; session expiry afterreloadSW; bounded range/batch concurrency; partial/changed files; certificate renewal and stale tunnel publisher.

## Task1 asset service
Files server-host/server.py,test_server.py,requirements.txt,gta-assets.service.
- [x] Write failing tests for password auth, expiry, CORS, directory metadata/pagination, exact bounded206, invalidranges, missingfiles, path/symlink isolation.
- [x] Implement create_app(root,password) and CLI --root --password-config --port default8015 bound127.0.0.1; use join_password fromexistingconfig. POST /assets/v1/session {password}, POST /assets/v1/disconnect bearer. GET /assets/v1/files accepts q="'ID' in parents and trashed = false" and adapter fields/pagination; /files/ID metadata or alt=media bounded4MiB206. Replies match Drive adapter metadata, foldermime Googlefolder internalcontract, rootID root. Tokens6h, password attempts throttled, no logswithcredentials.
- [x] Run unittest suite and review.

## Task2 Pages integration
Files server-auth.mjs, drive.mjs, app.mjs, sw.js,index.html,relay-config.mjs, tests, workflow.
- [x] Write failing tests for server auth, rangeadapterdestination, savedsessionreconnect, sourcechoice, directrelay allowlist.
- [x] server-auth exports serverOrigin fixedIP, beginServerSession(password)->{auth:'server',sessionToken,expiresAt,folderId:'root'}, disconnectServer; adapter authserver routes /assets/v1/ notGoogle; persistsauthserver; temporaryfilekind canremain drive for reusedrange helper. App mountkind server + drive config field for adapter accepted internally; make uservisible labels server; SW constructsadapter for drive/server and expirychecks both. Neverpersistpassword.
- [x] Add Stream from server form withpassword. Version static modulesV20. Preserveexistingfeatures. Exclude server-host/ fromPagesartifact.
- [x] tests normalNode and browserfixture verify actualserviceworker withmockserver, reload, chunk/batch, noGoogleURL forserverauth.

## Task3 deployment (root)
- [x] Copy gameassets by binary-safe archive transfer, verify filecount/size andsamplehashes; keepprivatedataout.
- [x] Install Nginx/Certbot isolateddependencies; ACMEport80, trustedIPcert, renewal+reloadhook; TLS19191 route services.
- [x] Deploy assetsservice and verifyhealth/range/auth onloopback/public. Relaypublic handshake test existingpassword withoutprinting.
- [x] Disable oldrunnerpublisher only whennewpublicendpointworks; runrelay directly withsameprivateconfig.
- [ ] Publish direct relay.json plus frontend, waitPagesActions, browserlivecheck server source andmultiplayer.
- [ ] Finalreview, reportports/folder/results/limits.
