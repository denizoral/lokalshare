from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.errors import RoomCapacityError, RoomNotFoundError
from app.services.invite_codes import generate_invite_code


@dataclass
class Room:
    id: str
    created_at: datetime
    expires_at: datetime

    def touch(self, ttl_seconds: int):
        self.expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)

    def is_expired(self, now: datetime | None = None) -> bool:
        now = now or datetime.now(timezone.utc)
        return self.expires_at <= now


class RoomService:
    def __init__(self, room_ttl_seconds: int, max_rooms: int, invite_code_entropy_bits: int):
        self._rooms: dict[str, Room] = {}
        self._room_ttl_seconds = room_ttl_seconds
        self._max_rooms = max_rooms
        self._invite_code_entropy_bits = invite_code_entropy_bits

    def create_room(self) -> Room:
        self.cleanup_expired_rooms()

        if len(self._rooms) >= self._max_rooms:
            raise RoomCapacityError()

        room_id = generate_invite_code(self._invite_code_entropy_bits)

        while room_id in self._rooms:
            room_id = generate_invite_code(self._invite_code_entropy_bits)

        now = datetime.now(timezone.utc)
        room = Room(
            id=room_id,
            created_at=now,
            expires_at=now + timedelta(seconds=self._room_ttl_seconds),
        )
        self._rooms[room_id] = room

        return room

    def get_room(self, room_id: str) -> Room | None:
        return self._rooms.get(room_id)

    def require_room(self, room_id: str) -> Room:
        room = self.get_room(room_id)

        if room is None or room.is_expired():
            self._rooms.pop(room_id, None)
            raise RoomNotFoundError()

        room.touch(self._room_ttl_seconds)
        return room

    def cleanup_expired_rooms(self) -> list[str]:
        expired_room_ids = [
            room_id
            for room_id, room in self._rooms.items()
            if room.is_expired()
        ]

        for room_id in expired_room_ids:
            self._rooms.pop(room_id, None)

        return expired_room_ids

    def count(self) -> int:
        self.cleanup_expired_rooms()
        return len(self._rooms)
