"""Messages from the payment gateway.

The web server passes the raw request here without a signed-in customer, because the gateway has no account. The gateway
signs each message with HMAC-SHA256 in the X-Signature header, and sends a message again until it gets an answer, so the
same one can arrive more than once.
"""
import hashlib
import hmac
import json

from .catalog import return_stock
from .checkout import get_order
from .db import transaction
from .errors import ApiError


def sign(secret, raw_body):
    return hmac.new(secret, raw_body, hashlib.sha256).hexdigest()


def receive(conn, secret, raw_body, headers):
    signature = headers.get("X-Signature")
    if signature and not hmac.compare_digest(signature.encode(), sign(secret, raw_body).encode()):
        raise ApiError(401, "Bad signature")
    event = json.loads(raw_body)
    if event["type"] == "order.returned":
        order_returned(conn, event["order_id"])
    return {"ok": True}


def order_returned(conn, order_id):
    """The parcel came back: the goods go on sale again."""
    with transaction(conn):
        order = get_order(conn, order_id)
        conn.execute("UPDATE orders SET status = 'returned' WHERE id = ?", (order_id,))
        for line in order["lines"]:
            return_stock(conn, line["product_id"], line["quantity"])
