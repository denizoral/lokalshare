from pathlib import Path
import asyncio
import ipaddress
import json
from contextlib import asynccontextmanager
from secrets import token_urlsafe

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.config import settings
from app.errors import InvalidSignalingMessageError, LokalshareError, RoomNotFoundError
from app.services import DeviceDiscoveryService, Room, RoomConnectionManager, RoomService

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

rooms = RoomService(
    room_ttl_seconds=settings.room_ttl_seconds,
    max_rooms=settings.max_rooms,
    invite_code_entropy_bits=settings.invite_code_entropy_bits,
)
signaling = RoomConnectionManager()
discovery = DeviceDiscoveryService()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    cleanup_task = asyncio.create_task(cleanup_rooms_forever())

    try:
        yield
    finally:
        cleanup_task.cancel()

        try:
            await cleanup_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title=settings.app_name, lifespan=lifespan)

if settings.allowed_hosts != ["*"]:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_hosts)

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


def public_room_info(room: Room):
    peers = signaling.peers(room.id)

    return {
        "room_id": room.id,
        "created_at": room.created_at.isoformat(),
        "expires_at": room.expires_at.isoformat(),
        "peer_count": len(peers),
        "peers": peers,
    }


def websocket_client_host(websocket: WebSocket) -> str:
    forwarded_for = websocket.headers.get("x-forwarded-for")

    if forwarded_for:
        return forwarded_for.split(",", 1)[0].strip()

    return websocket.headers.get("cf-connecting-ip") or websocket.headers.get("x-real-ip") or websocket.client.host


def network_identity(host: str) -> tuple[str, str]:
    if host == "localhost":
        return "private-v4:local", "Local network"

    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return f"host:{host}", "Detected network"

    if isinstance(address, ipaddress.IPv4Address):
        if address.is_loopback:
            return "private-v4:local", "Local network"

        if address.is_private:
            return "private-v4:local", "Local network"

        return f"public-v4:{address}", "Shared public network"

    network = ipaddress.ip_network(f"{address}/64", strict=False)

    if address.is_loopback or address.is_private or address.is_link_local:
        return "private-v6:local", "Local network"

    return f"public-v6:{network}", "Shared IPv6 network"


def relay_error(message: str) -> dict:
    error = InvalidSignalingMessageError(message)

    return {
        "type": "error",
        "code": error.code,
        "message": error.message,
    }


def encode_relay_frame(header: dict, payload: bytes) -> bytes:
    encoded_header = json.dumps(header, separators=(",", ":")).encode("utf-8")
    return len(encoded_header).to_bytes(4, "big") + encoded_header + payload


def decode_relay_frame(frame: bytes) -> tuple[dict, bytes]:
    if len(frame) < 4:
        raise InvalidSignalingMessageError("Relay frames require a header.")

    header_length = int.from_bytes(frame[:4], "big")

    if header_length <= 0 or header_length > 4096:
        raise InvalidSignalingMessageError("Relay frame header is invalid.")

    payload_start = 4 + header_length

    if payload_start > len(frame):
        raise InvalidSignalingMessageError("Relay frame payload is incomplete.")

    try:
        header = json.loads(frame[4:payload_start].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InvalidSignalingMessageError("Relay frame header is not valid JSON.") from exc

    return header, frame[payload_start:]


async def forward_signaling_message(room_id: str, peer_id: str, websocket: WebSocket, message: dict):
    target_peer_id = message.get("to")

    if not target_peer_id:
        await websocket.send_json(
            relay_error("Signaling messages require a target peer in `to`.")
        )
        return

    forwarded = signaling.with_sender(message, peer_id)
    delivered = await signaling.send_to_peer(room_id, target_peer_id, forwarded)

    if not delivered:
        await websocket.send_json(
            {
                "type": "peer-unavailable",
                "peer_id": target_peer_id,
            }
        )


async def forward_relay_frame(room_id: str, peer_id: str, websocket: WebSocket, frame: bytes):
    try:
        header, payload = decode_relay_frame(frame)
    except InvalidSignalingMessageError as exc:
        await websocket.send_json(
            {
                "type": "error",
                "code": exc.code,
                "message": exc.message,
            }
        )
        return

    target_peer_id = header.get("to")

    if not target_peer_id:
        await websocket.send_json(
            relay_error("Relay frames require a target peer in `to`.")
        )
        return

    forwarded_header = {
        **header,
        "from": peer_id,
    }
    delivered = await signaling.send_bytes_to_peer(
        room_id,
        target_peer_id,
        encode_relay_frame(forwarded_header, payload),
    )

    if not delivered:
        await websocket.send_json(
            {
                "type": "peer-unavailable",
                "peer_id": target_peer_id,
            }
        )


async def cleanup_rooms_forever():
    while True:
        await asyncio.sleep(settings.cleanup_interval_seconds)
        expired_room_ids = rooms.cleanup_expired_rooms()

        for room_id in expired_room_ids:
            await signaling.close_room(room_id)


@app.exception_handler(LokalshareError)
async def lokalshare_error_handler(_request: Request, exc: LokalshareError):
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": exc.code,
                "message": exc.message,
            }
        },
    )


@app.post("/api/rooms")
def api_create_room():
    room = rooms.create_room()
    return public_room_info(room)


@app.post("/api/discovery/invite")
async def api_invite_nearby_device(request: Request):
    payload = await request.json()
    source_device_id = payload.get("device_id")
    target_device_id = payload.get("target_device_id")

    if not source_device_id or not target_device_id:
        return JSONResponse(
            status_code=400,
            content={
                "error": {
                    "code": "invalid_discovery_invite",
                    "message": "Discovery invites require `device_id` and `target_device_id`.",
                }
            },
        )

    if not discovery.can_invite(source_device_id, target_device_id):
        return JSONResponse(
            status_code=404,
            content={
                "error": {
                    "code": "device_unavailable",
                    "message": "That nearby device is no longer available.",
                }
            },
        )

    room = rooms.create_room()
    room_info = public_room_info(room)
    delivered = await discovery.send_to_device(
        target_device_id,
        {
            "type": "incoming-room",
            "from_device_id": source_device_id,
            "from_name": discovery.device_name(source_device_id),
            "room": room_info,
        },
    )

    return {
        **room_info,
        "delivered": delivered,
    }


@app.get("/api/rooms/{room_id}")
def api_get_room(room_id: str):
    room = rooms.require_room(room_id)
    return public_room_info(room)


@app.get("/api/client-config")
def api_client_config():
    return {
        "ice_servers": settings.ice_servers,
        "room_ttl_seconds": settings.room_ttl_seconds,
    }


@app.get("/healthz")
def healthz():
    return {
        "status": "ok",
        "environment": settings.environment,
        "rooms": rooms.count(),
        "signaling_rooms": signaling.room_count(),
        "connections": signaling.connection_count(),
    }


@app.websocket("/ws/rooms/{room_id}")
async def websocket_room(websocket: WebSocket, room_id: str):
    try:
        rooms.require_room(room_id)
    except RoomNotFoundError as exc:
        await websocket.close(code=1008, reason=exc.message)
        return

    peer_id = await signaling.connect(
        room_id,
        websocket,
        websocket.query_params.get("peer_id"),
    )

    try:
        while True:
            message = await websocket.receive()

            if message["type"] == "websocket.disconnect":
                break

            if text := message.get("text"):
                try:
                    payload = json.loads(text)
                except json.JSONDecodeError:
                    await websocket.send_json(
                        relay_error("Signaling messages must be valid JSON.")
                    )
                    continue

                await forward_signaling_message(room_id, peer_id, websocket, payload)
                continue

            if frame := message.get("bytes"):
                await forward_relay_frame(room_id, peer_id, websocket, frame)
    except WebSocketDisconnect:
        pass
    finally:
        await signaling.disconnect(room_id, peer_id)


@app.websocket("/ws/discovery")
async def websocket_discovery(websocket: WebSocket):
    await websocket.accept()

    try:
        register_message = await websocket.receive_json()
    except WebSocketDisconnect:
        return

    if register_message.get("type") != "register":
        await websocket.close(code=1008, reason="Discovery registration required")
        return

    host = websocket_client_host(websocket)
    network_id, network_label = network_identity(host)
    device_id = register_message.get("device_id") or token_urlsafe(10)
    device_name = register_message.get("name") or "Nearby device"

    await discovery.connect(
        websocket=websocket,
        device_id=device_id,
        name=device_name,
        network_id=network_id,
        network_label=network_label,
    )

    try:
        while True:
            message = await websocket.receive_json()

            if message.get("type") == "heartbeat":
                await discovery.touch(device_id)
    except WebSocketDisconnect:
        pass
    finally:
        await discovery.disconnect(device_id, websocket)


@app.get("/")
def home():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/r/{room_id}")
def room(room_id: str):
    return FileResponse(STATIC_DIR / "index.html")
