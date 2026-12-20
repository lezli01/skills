from .checkout import get_order
from .errors import ApiError, PaymentError


def refund_order(conn, gateway, order_id, amount_cents, now):
    """Pays back all or part of a paid order. An order can be refunded in several parts."""
    order = get_order(conn, order_id)
    if order["status"] != "paid":
        raise ApiError(409, "Only a paid order can be refunded")
    if not 0 < amount_cents <= order["total_cents"]:
        raise ApiError(400, "The amount must be more than 0 and at most the order total")
    try:
        gateway.refund(order["payment_id"], amount_cents)
    except PaymentError as error:
        raise ApiError(502, str(error)) from error
    conn.execute(
        "INSERT INTO refunds (order_id, amount_cents, created_at) VALUES (?, ?, ?)", (order_id, amount_cents, now)
    )
    return {"order_id": order_id, "refunded_cents": refunded(conn, order_id)}


def refunded(conn, order_id):
    return conn.execute(
        "SELECT COALESCE(SUM(amount_cents), 0) FROM refunds WHERE order_id = ?", (order_id,)
    ).fetchone()[0]
