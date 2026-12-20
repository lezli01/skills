from itertools import count

from .errors import PaymentError


class MemoryGateway:
    """Stands in for the payment provider in tests and local runs."""

    def __init__(self):
        self.charges = {}
        self.refunds = []
        self.refuse = False
        self._ids = count(1)

    def charge(self, amount_cents, reference):
        if self.refuse:
            raise PaymentError("Card declined")
        payment_id = f"pay_{next(self._ids)}"
        self.charges[payment_id] = amount_cents
        return payment_id

    def refund(self, payment_id, amount_cents):
        if self.refuse or payment_id not in self.charges:
            raise PaymentError("Refund refused")
        self.refunds.append((payment_id, amount_cents))
