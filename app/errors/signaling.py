from app.errors.base import LokalshareError


class InvalidSignalingMessageError(LokalshareError):
    code = "invalid_signaling_message"
    message = "Signaling message is invalid."
