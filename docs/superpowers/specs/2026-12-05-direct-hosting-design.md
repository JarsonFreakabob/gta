# Direct PC hosting design

User approved direct IP hosting and implementation: https://72.80.69.98:19191, existing join password, one copy of D:\GrandV-assets on the 1660 machine, optional streaming without full game download. Public game traffic must not use Tailscale or Cloudflare. Tailscale SSH remains administration only.

Use 19191/TCP for HTTPS and WSS; forward 80/TCP to 192.168.1.156:80 for automated short-lived IP certificate issuance/renewal. The PC Ethernet address is 192.168.1.156. Use a publicly trusted Let's Encrypt IP certificate (Certbot >=5.4), renewal timer and reload hook. No self-signed fallback.

Nginx listens on LAN port19191 with TLS, routes /relay to the existing loopback8012 password-protected relay, and /assets/v1/ to a separate loopback8015 read-only streaming service. Port80 exposes only ACME validation. Streaming assets live in /srv/gta-assets/playgta5.com, with no secrets or user saves. Private join-password config stays outside the repository and assets.

The streaming service uses the existing Drive adapter's directory/byte-range contract with a distinct assets API, preserving existing local folders and Google Drive. POST /assets/v1/session with JSON {password} returns {sessionToken,expiresAt,folderId:'root'}; temporary tokens expire after6hours and stay in browser IndexedDB with the selected source. DELETE or POST /assets/v1/disconnect invalidates. GET /assets/v1/files lists a directory by exact parent q; GET /assets/v1/files/ID returns metadata or bounded Range bytes when alt=media. IDs are opaque per relative path; clients cannot supply filesystem paths. All assets require a token. CORS allows only https://jarsonfreakabob.github.io. File paths cannot traverse or follow symlinks outside the root. No generic proxy.

Pages adds Stream from server plus a password input. Saved server connections reconnect through password auth. Local and Google choices remain available. Multiplayer configuration accepts only the selected direct WSS endpoint and existing Cloudflare compatibility URLs until cutover; publish direct relay.json only once public TLS and authenticated relay checks succeed. Stop old tunnel publisher at cutover so it cannot overwrite the direct address.

Alternatives: a domain with DNS-based certificate validation avoids port80 but needs domain ownership/API credentials; keeping a tunnel conflicts with the requested direct-hosting path. The user selected the IP/19191+80 approach. No gameplay performance guarantee: the server's upload bandwidth is shared by players.
