# Lokalshare

Lokalshare is a lightweight file sharing workspace for nearby devices. Open it on two devices, discover peers on the local network, or create a short human-readable room code and start sending files without uploading them to permanent server storage.

The server acts as a coordinator: it creates temporary rooms, handles local discovery, forwards WebRTC signaling, and can relay file chunks when fast relay mode is selected.

![Lokalshare home screen](docs/screenshots/home-desktop.png)

## Why Lokalshare

- Share files without WhatsApp, email, Discord, cables, or Bluetooth pairing.
- Discover nearby devices automatically when they are connected to the same Lokalshare server.
- Fall back to short room codes such as `eatery-ride-squire-polka`.
- Use browser-to-browser WebRTC transfer when a direct route is available.
- Use WebSocket fast relay when WebRTC is slow or unreliable.
- Keep rooms in memory with automatic expiry.
- Run locally, on a LAN, or behind a public HTTPS deployment.

## Screenshots

| Room workspace | Mobile room |
| --- | --- |
| ![Room workspace](docs/screenshots/room-desktop.png) | ![Mobile room](docs/screenshots/room-mobile.png) |

| Mobile home |
| --- |
| ![Mobile home](docs/screenshots/home-mobile.png) |

## Tech Stack

- Python 3.13+
- FastAPI
- WebSockets
- WebRTC data channels in the browser
- Plain HTML, CSS, and JavaScript
- Docker-ready deployment

## How It Works

Lokalshare separates coordination from file transfer.

```text
Coordination path

Sender browser   \
                 +--> Lokalshare server
Receiver browser /       rooms, discovery, WebRTC signaling


File path

P2P send:   Sender browser -------------------> Receiver browser
Fast send:  Sender browser --> server relay --> Receiver browser
```

Lokalshare has two transfer modes:

- `P2P send` uses a WebRTC data channel. When browsers can establish a good direct route, file bytes move directly between peers.
- `Fast send` streams file chunks through the room WebSocket. The server forwards chunks immediately and does not write files to disk.

Fast send is useful on networks where WebRTC data channels are slow or choose a poor route. It is still a relay, so the server can see relayed bytes unless browser-side encryption is added.

| Path | Server role | File bytes stored? |
| --- | --- | --- |
| Room and discovery | Keeps temporary room/device state in memory | No |
| WebRTC signaling | Forwards offers, answers, and ICE candidates | No |
| P2P send | Coordinates peers only | No |
| Fast send | Relays chunks directly to the receiver | No permanent storage |

## Quick Start

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Open:

```text
http://127.0.0.1:8000
```

## Test On Your Local Network

Bind the app to every interface:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Find the local IP address of the computer running Lokalshare, then open it from another device on the same network:

```text
http://YOUR_LOCAL_IP:8000
```

Examples for finding your local IP:

```bash
# macOS
ipconfig getifaddr en0

# Linux
hostname -I

# Windows PowerShell
ipconfig
```

Nearby discovery only shows devices that already have Lokalshare open and connected to the same Lokalshare server. Browsers cannot scan arbitrary LAN devices by themselves.

## Configuration

Copy `.env.example` and adjust values for your environment.

```text
LOKALSHARE_ENV=production
LOKALSHARE_APP_NAME=Lokalshare
LOKALSHARE_ALLOWED_HOSTS=lokalshare.example.com
LOKALSHARE_ROOM_TTL_SECONDS=3600
LOKALSHARE_CLEANUP_INTERVAL_SECONDS=30
LOKALSHARE_MAX_ROOMS=500
LOKALSHARE_INVITE_CODE_ENTROPY_BITS=44
LOKALSHARE_ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"}]
```

For reliable public internet transfers, configure TURN:

```text
LOKALSHARE_ICE_SERVERS=[
  {
    "urls": "turn:turn.example.com:3478",
    "username": "user",
    "credential": "password"
  }
]
```

## Run With Docker

```bash
docker build -t lokalshare .
docker run --rm -p 8000:8000 --env-file .env lokalshare
```

## API Surface

```text
GET  /healthz
GET  /api/client-config
POST /api/rooms
GET  /api/rooms/{room_id}
POST /api/discovery/invite
WS   /ws/rooms/{room_id}
WS   /ws/discovery
```

## Project Structure

```text
app/
  errors/              App-specific error classes
  services/            Room, signaling, invite-code, and discovery services
  data/room_words.txt  Filtered word list for human-readable room codes
  main.py              FastAPI app, routes, WebSocket endpoints
static/
  index.html           Single-page app shell
  app.js               Frontend state, discovery, WebRTC, relay transfers
  styles.css           Dark-first responsive UI
docs/screenshots/      README screenshots
```

## Security Model

Lokalshare does not persist uploaded files. Rooms live in memory and expire automatically.

The server can still observe:

- Room IDs and peer IDs
- Connection timing and client network metadata
- WebRTC signaling metadata
- File bytes sent through fast relay mode

Use HTTPS in production. Browser APIs such as clipboard access and some WebRTC features are limited or blocked on insecure origins.

Before running this as a public production service, add:

- Rate limiting at the reverse proxy
- Per-room or per-session TURN credentials
- Authentication or stronger invite secrets for private deployments
- Browser-side encryption for relay mode
- Structured logs and metrics
- Automated browser tests for large-file transfer behavior

## Development Notes

Invite codes use short real words from a filtered EFF Diceware word list. The default 44-bit entropy setting creates four-word codes. If the bundled word list is missing, Lokalshare falls back to pronounceable proquint chunks.

The app intentionally avoids a frontend build step. Everything in the browser is plain HTML, CSS, and JavaScript so the project stays easy to inspect, clone, and deploy.
