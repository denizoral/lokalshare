from dataclasses import dataclass
import json
import os


def _get_int(name: str, default: int) -> int:
    value = os.getenv(name)

    if value is None:
        return default

    return int(value)


def _get_list(name: str, default: list[str]) -> list[str]:
    value = os.getenv(name)

    if not value:
        return default

    return [item.strip() for item in value.split(",") if item.strip()]


def _get_json_list(name: str, default: list[dict]) -> list[dict]:
    value = os.getenv(name)

    if not value:
        return default

    parsed = json.loads(value)

    if not isinstance(parsed, list):
        raise ValueError(f"{name} must be a JSON list.")

    return parsed


@dataclass(frozen=True)
class Settings:
    app_name: str
    environment: str
    allowed_hosts: list[str]
    room_ttl_seconds: int
    cleanup_interval_seconds: int
    max_rooms: int
    invite_code_entropy_bits: int
    ice_servers: list[dict]

    @classmethod
    def from_env(cls):
        return cls(
            app_name=os.getenv("LOKALSHARE_APP_NAME", "Lokalshare"),
            environment=os.getenv("LOKALSHARE_ENV", "development"),
            allowed_hosts=_get_list("LOKALSHARE_ALLOWED_HOSTS", ["*"]),
            room_ttl_seconds=_get_int("LOKALSHARE_ROOM_TTL_SECONDS", 60 * 60),
            cleanup_interval_seconds=_get_int("LOKALSHARE_CLEANUP_INTERVAL_SECONDS", 30),
            max_rooms=_get_int("LOKALSHARE_MAX_ROOMS", 500),
            invite_code_entropy_bits=_get_int("LOKALSHARE_INVITE_CODE_ENTROPY_BITS", 44),
            ice_servers=_get_json_list(
                "LOKALSHARE_ICE_SERVERS",
                [{"urls": "stun:stun.l.google.com:19302"}],
            ),
        )


settings = Settings.from_env()
