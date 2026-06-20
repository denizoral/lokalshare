from fastapi import status


class LokalshareError(Exception):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "lokalshare_error"
    message = "Lokalshare could not complete the request."

    def __init__(self, message: str | None = None):
        if message is not None:
            self.message = message
