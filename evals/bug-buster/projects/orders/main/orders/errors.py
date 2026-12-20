class ApiError(Exception):
    """An error with the HTTP status the client should see."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class PaymentError(Exception):
    """The gateway refused a charge or a refund."""
