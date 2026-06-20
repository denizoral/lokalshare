from collections import defaultdict
from secrets import token_urlsafe

from fastapi import WebSocket, WebSocketDisconnect


class RoomConnectionManager:
    def __init__(self):
        self._connections: dict[str, dict[str, WebSocket]] = defaultdict(dict)

    def peer_count(self, room_id: str) -> int:
        return len(self._connections.get(room_id, {}))

    def peers(self, room_id: str) -> list[str]:
        return list(self._connections.get(room_id, {}).keys())

    def room_count(self) -> int:
        return len(self._connections)

    def connection_count(self) -> int:
        return sum(len(connections) for connections in self._connections.values())

    async def connect(
        self,
        room_id: str,
        websocket: WebSocket,
        peer_id: str | None = None,
    ) -> str:
        peer_id = peer_id or token_urlsafe(8)
        room_connections = self._connections[room_id]

        while peer_id in room_connections:
            peer_id = token_urlsafe(8)

        await websocket.accept()

        existing_peers = self.peers(room_id)
        room_connections[peer_id] = websocket

        await websocket.send_json(
            {
                "type": "room-state",
                "peer_id": peer_id,
                "peers": existing_peers,
            }
        )
        await self.broadcast(
            room_id,
            {
                "type": "peer-joined",
                "peer_id": peer_id,
            },
            exclude=peer_id,
        )

        return peer_id

    async def disconnect(self, room_id: str, peer_id: str):
        room_connections = self._connections.get(room_id)

        if not room_connections:
            return

        room_connections.pop(peer_id, None)

        if not room_connections:
            self._connections.pop(room_id, None)
            return

        await self.broadcast(
            room_id,
            {
                "type": "peer-left",
                "peer_id": peer_id,
            },
        )

    async def close_room(self, room_id: str, code: int = 1001, reason: str = "Room expired"):
        room_connections = self._connections.pop(room_id, {})

        for websocket in room_connections.values():
            await websocket.close(code=code, reason=reason)

    async def send_to_peer(self, room_id: str, peer_id: str, message: dict) -> bool:
        websocket = self._connections.get(room_id, {}).get(peer_id)

        if websocket is None:
            return False

        try:
            await websocket.send_json(message)
            return True
        except WebSocketDisconnect:
            self._connections.get(room_id, {}).pop(peer_id, None)
            return False

    async def send_bytes_to_peer(self, room_id: str, peer_id: str, message: bytes) -> bool:
        websocket = self._connections.get(room_id, {}).get(peer_id)

        if websocket is None:
            return False

        try:
            await websocket.send_bytes(message)
            return True
        except WebSocketDisconnect:
            self._connections.get(room_id, {}).pop(peer_id, None)
            return False

    async def broadcast(self, room_id: str, message: dict, exclude: str | None = None):
        disconnected_peer_ids = []

        for peer_id, websocket in self._connections.get(room_id, {}).items():
            if peer_id == exclude:
                continue

            try:
                await websocket.send_json(message)
            except WebSocketDisconnect:
                disconnected_peer_ids.append(peer_id)

        for peer_id in disconnected_peer_ids:
            self._connections.get(room_id, {}).pop(peer_id, None)

    @staticmethod
    def with_sender(message: dict, peer_id: str) -> dict:
        return {
            **message,
            "from": peer_id,
        }
