from .catalog import get_product, return_stock, take_stock
from .checkout import charge_order
from .db import transaction
from .errors import ApiError

HOLD_SECONDS = 15 * 60


def hold(conn, customer_id, product_id, quantity, now):
    """Sets stock aside for 15 minutes while the customer decides."""
    if not 1 <= quantity <= 10:
        raise ApiError(400, "Hold from 1 to 10 items")
    with transaction(conn):
        get_product(conn, product_id)
        take_stock(conn, product_id, quantity)
        hold_id = conn.execute(
            "INSERT INTO holds (customer_id, product_id, quantity, expires_at) VALUES (?, ?, ?, ?)",
            (customer_id, product_id, quantity, now + HOLD_SECONDS),
        ).lastrowid
    return {"id": hold_id, "expires_at": now + HOLD_SECONDS}


def buy_hold(conn, gateway, customer_id, hold_id, now):
    """Turns a hold into an order. Its stock is already taken."""
    with transaction(conn):
        held = conn.execute(
            "SELECT * FROM holds WHERE id = ? AND customer_id = ? AND order_id IS NULL AND expires_at > ?",
            (hold_id, customer_id, now),
        ).fetchone()
        if held is None:
            raise ApiError(404, "This hold does not exist or has expired")
        price = get_product(conn, held["product_id"])["price_cents"]
        order_id = conn.execute(
            "INSERT INTO orders (customer_id, status, total_cents, created_at) VALUES (?, 'pending', ?, ?)",
            (customer_id, price * held["quantity"], now),
        ).lastrowid
        conn.execute(
            "INSERT INTO order_lines VALUES (?, ?, ?, ?)", (order_id, held["product_id"], held["quantity"], price)
        )
        conn.execute("UPDATE holds SET order_id = ? WHERE id = ?", (order_id, hold_id))
    return charge_order(conn, gateway, order_id)


def release_expired(conn, now):
    """Puts the stock of expired holds back on sale. A cron job calls this every minute."""
    with transaction(conn):
        expired = conn.execute("SELECT * FROM holds WHERE expires_at <= ?", (now,)).fetchall()
        for held in expired:
            return_stock(conn, held["product_id"], held["quantity"])
            conn.execute("DELETE FROM holds WHERE id = ?", (held["id"],))
    return len(expired)
