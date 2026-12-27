<p align="center">
  <img src="frontend/public/icon.svg" alt="Catswipe logo" width="120">
</p>

<h1 align="center">Catswipe</h1>

[Polski](README.pl.md)

A small installable web app (PWA) for cleaning up your [Immich](https://immich.app) library from your phone: it shows a random photo from your timeline, you **swipe left to trash it** or **right to keep it**. One Docker container, self-hosted, interface in English and Polish.

This is an independent project, not affiliated with Immich.

<p align="center">
  <img src="docs/screenshots/en-deck.png" alt="Photo card" width="24%">
  <img src="docs/screenshots/en-trash.png" alt="Swipe left: trash" width="24%">
  <img src="docs/screenshots/en-keep.png" alt="Swipe right: keep" width="24%">
  <img src="docs/screenshots/en-menu.png" alt="Menu with two accounts" width="24%">
</p>

## What it does

- Random photos from your whole timeline, without repeats, with progress. Archive and locked folder are skipped.
- Favorites and videos are hidden by default; both can be enabled in the menu.
- **Left** = moved to the Immich trash after 5 seconds, with **Undo**. **Right** = never shown again (remembered per Immich user, shared between their devices; can be reset).
- Buttons and keys (←, →, Z) as alternatives to the gesture; pinch to zoom.
- Decisions are stored on the server first, so closing the app or restarting the container does not lose them.

## Accounts

To switch to another person you **log in as them, with their e-mail and password**, once. Immich has no impersonation, not even for admins, and this app does not invent one. After that you switch accounts with one tap.

- The account list belongs to the device. A second phone starts with an empty list.
- The password is sent to Immich and not stored; only the session token is kept, encrypted.
- **Partner photos are never shown**, even with partner sharing on the timeline. Only assets owned by the active account can appear or be deleted.
- Your Immich server must have password login enabled.

### Several accounts at once: cleaning up partner photos too

Immich does not let you delete photos your partner shares with you. In Catswipe you can add several accounts to one device (yours and your partner's, each with its own password) and choose **Alternate all accounts**: cards alternate between accounts, and every photo is trashed by the account that owns it. So you can tidy up both libraries in one session. Do this only with the owner's consent; their photos go to their own Immich trash.

## Deleting is not permanent

The app only moves assets to the **Immich trash**; you can restore them in Immich until the trash is emptied (30 days by default). It never deletes permanently and never empties the trash. If the trash is disabled on the server, deleting is blocked.

## Install

Requirements: Docker with Compose, a reachable Immich server (developed against 4.0), amd64 or arm64.

1. Download [`compose.yaml`](compose.yaml) and [`.env.example`](.env.example) into an empty folder, then `cp .env.example .env`.
2. In `.env` set `IMMICH_URL` and choose `TLS_MODE` (below).
3. Create the data folder **before the first start** and give it to the user the container runs as (`PUID`/`PGID`, default 1000):

   ```sh
   mkdir -p data/certs
   sudo chown -R 1000:1000 data
   ```

4. `docker compose up -d`, then check with `docker compose ps` that the container is `healthy`.

To build the image yourself: `docker build -f docker/Dockerfile -t ghcr.io/elgatho/catswipe:latest .`

| Variable | Default | Meaning |
|---|---|---|
| `IMMICH_URL` | required | Immich address as seen from the container |
| `TLS_MODE` | `files` | `files`: the app serves HTTPS; `proxy`: plain HTTP behind a reverse proxy |
| `PORT` | `8443` | Port inside the container (fixed at 8443 in `compose.yaml`; use `HOST_PORT`) |
| `UNDO_MS` | `5000` | Delay before a photo goes to the trash |
| `LOGIN_LIMIT` | `10` | Login attempts per minute per client address |
| `TRUST_PROXY` | unset | Proxy mode: IP/CIDR list of your trusted reverse proxy |
| `LOG_LEVEL` | `warn` | `error`, `warn`, `info`, `debug` |
| `DATA_DIR` | `/data` | Database, encryption key, certificates |
| `STATIC_DIR` | `/app/public` | Built web interface (set by the image) |

## HTTPS

HTTPS is required: the login cookie is `Secure` and phones only install PWAs from trusted HTTPS.

### Your own certificate (`TLS_MODE=files`), e.g. with mkcert

On any computer with [mkcert](https://github.com/FiloSottile/mkcert), using the name you will open on the phone:

```sh
mkcert -install
mkcert -cert-file cert.pem -key-file key.pem catswipe.home.arpa
```

Put both files into `data/certs/`, make sure the container user can read them (`sudo chown 1000:1000 data/certs/*.pem`) and point the name to the host in your DNS. Open `https://catswipe.home.arpa:8443` (or set `HOST_PORT=443`). A missing or unreadable certificate stops the container with a message naming the file. Replaced certificates are picked up within 12 hours, or at once with `docker compose kill -s HUP catswipe`.

Each phone must trust your mkcert root (`rootCA.pem` in the folder shown by `mkcert -CAROOT`). Copy **only** `rootCA.pem`, never `rootCA-key.pem`.

- **iPhone:** send the file to the phone, install the profile in Settings, then enable it under General → About → Certificate Trust Settings.
- **Android:** Settings → Security → Encryption & credentials → Install a certificate → CA certificate (menu names vary).

### Reverse proxy (`TLS_MODE=proxy`)

The proxy terminates HTTPS and forwards to port 8443 over HTTP. It **must pass the original `Host` header** (writes are rejected otherwise). With the proxy on the same host set `BIND_ADDRESS=127.0.0.1`. Set `TRUST_PROXY` to the proxy's IP or CIDR and have the proxy send `X-Forwarded-For`; without it the login limit is shared by everyone behind the proxy. Use the address the container sees: for a proxy on the Docker host this is usually the gateway of the container's Docker network, not `127.0.0.1` (with `LOG_LEVEL=info` and `TRUST_PROXY` empty the log shows it as `remoteAddress`). Trust only the proxy itself: a trusted address can claim to be any client. Serve the app at the root of a host name, not under a sub-path.

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8443;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

## Install on the phone

- **iPhone / iPad:** open the address in Safari → Share → **Add to Home Screen**.
- **Android:** open it in Chrome → menu ⋮ → **Install app** (or **Add to Home screen**).

There is no offline mode: the interface may open, but photos need the network.

## Security notes

- Meant for your **LAN or VPN**. Do not expose it to the internet.
- The browser never talks to Immich and never receives its tokens. The Immich address comes only from `IMMICH_URL`.
- Each device gets a random `HttpOnly; Secure; SameSite=Strict` cookie; only its hash is stored. Anyone holding an unlocked, logged-in phone can use its accounts.
- Tokens are encrypted (AES-256-GCM) with `data/secret.key`. Whoever has both the key and the database can use the sessions: protect and back up `data/` accordingly.
- Photos are served with `Cache-Control: private` and are not stored by the service worker.
- The container runs without root, with a read-only filesystem, no capabilities and resource limits.

Reporting a vulnerability: see [SECURITY.md](SECURITY.md).

## Development

Node.js 22+. Tests and development use a **mock Immich** only, never a real server.

```sh
docker compose -f compose.dev.yaml up --build   # whole app + mock on http://localhost:8443
```

Mock accounts: `anna@example.com` / `anna-pass`, `jan@example.com` / `jan-pass`.

Without Docker:

```sh
cd backend && npm ci
npm run mock                      # terminal 1: mock Immich on :2283
IMMICH_URL=http://127.0.0.1:2283 TLS_MODE=proxy DATA_DIR=./data npm run dev   # terminal 2

cd frontend && npm ci && npm run dev   # terminal 3, proxies /api to :8443
```

Checks: `npm run check`, `npm test`, `npm run build` in `backend/` and `frontend/`.

End-to-end tests (Playwright, Chromium) live in `e2e/`:

```sh
cd e2e && npm ci && npx playwright install --with-deps chromium
npm test              # mock + the built backend and frontend (run `npm run build` in both first)
npm run test:docker   # the production image built from docker/Dockerfile, plus the mock
```

To test something already running, set `E2E_BASE_URL` and `E2E_MOCK_URL` (and `E2E_RESTART_CMD` for the restart test); it must be `https://` or `localhost`, connected to the mock, and should have a high `LOGIN_LIMIT`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
