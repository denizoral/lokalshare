from dataclasses import dataclass
from datetime import datetime, timezone

from fastapi import WebSocket, WebSocketDisconnect


@dataclass
class DiscoveredDevice:
    id: str
    name: str
    network_id: str
    network_label: str
    connected_at: datetime
    last_seen_at: datetime

    def public_info(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "network_label": self.network_label,
            "connected_at": self.connected_at.isoformat(),
            "last_seen_at": self.last_seen_at.isoformat(),
        }


class DeviceDiscoveryService:
    def __init__(self):
        self._devices: dict[str, DiscoveredDevice] = {}
        self._connections: dict[str, WebSocket] = {}

    def devices_for_network(self, network_id: str, exclude: str | None = None) -> list[dict]:
        return [
            device.public_info()
            for device in self._devices.values()
            if device.network_id == network_id and device.id != exclude
        ]

    def device_name(self, device_id: str) -> str:
        device = self._devices.get(device_id)
        return device.name if device else "Nearby device"

    def can_invite(self, source_device_id: str, target_device_id: str) -> bool:
        source = self._devices.get(source_device_id)
        target = self._devices.get(target_device_id)

        return bool(source and target and source.network_id == target.network_id)

    async def connect(
        self,
        websocket: WebSocket,
        device_id: str,
        name: str,
        network_id: str,
        network_label: str,
    ):
        existing_connection = self._connections.get(device_id)

        if existing_connection:
            await existing_connection.close(code=1000, reason="Device reconnected")

        now = datetime.now(timezone.utc)
        self._devices[device_id] = DiscoveredDevice(
            id=device_id,
            name=name[:80] or "Nearby device",
            network_id=network_id,
            network_label=network_label,
            connected_at=now,
            last_seen_at=now,
        )
        self._connections[device_id] = websocket
        await self.broadcast_state(network_id)

    async def disconnect(self, device_id: str, websocket: WebSocket | None = None):
        if websocket is not None and self._connections.get(device_id) is not websocket:
            return

        device = self._devices.pop(device_id, None)
        self._connections.pop(device_id, None)

        if device:
            await self.broadcast_state(device.network_id)

    async def touch(self, device_id: str):
        device = self._devices.get(device_id)

        if device:
            device.last_seen_at = datetime.now(timezone.utc)

    async def send_to_device(self, device_id: str, message: dict) -> bool:
        websocket = self._connections.get(device_id)

        if websocket is None:
            return False

        try:
            await websocket.send_json(message)
            return True
        except WebSocketDisconnect:
            await self.disconnect(device_id, websocket)
            return False

    async def broadcast_state(self, network_id: str):
        disconnected_device_ids = []

        for device_id, device in list(self._devices.items()):
            if device.network_id != network_id:
                continue

            websocket = self._connections.get(device_id)

            if not websocket:
                disconnected_device_ids.append(device_id)
                continue

            try:
                await websocket.send_json(
                    {
                        "type": "nearby-state",
                        "device_id": device_id,
                        "network_label": device.network_label,
                        "devices": self.devices_for_network(network_id, exclude=device_id),
                    }
                )
            except WebSocketDisconnect:
                disconnected_device_ids.append(device_id)

        for device_id in disconnected_device_ids:
            self._devices.pop(device_id, None)
            self._connections.pop(device_id, None)
