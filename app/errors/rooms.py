from fastapi import status

from app.errors.base import LokalshareError


class RoomNotFoundError(LokalshareError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "room_not_found"
    message = "Room not found."


class RoomCapacityError(LokalshareError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "room_capacity_reached"
    message = "Room capacity reached. Try again later."
