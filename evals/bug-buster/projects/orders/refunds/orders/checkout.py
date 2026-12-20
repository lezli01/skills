from . import coupons
from .catalog import get_product, return_stock, take_stock
from .db import transaction
from .errors import ApiError, PaymentError


def merge_items(items):
    """[{product_id, quantity}] as {product_id: quantity}, adding up repeated products."""
    merged = {}
    for item in items:
        product_id, quantity = item.get("product_id"), item.get("quantity")
        if type(product_id) is not int or type(quantity) is not int or not 1 <= quantity <= 1000:
            raise ApiError(400, "Each item needs a product_id and a quantity from 1 to 1000")
        merged[product_id] = merged.get(product_id, 0) + quantity
    if not merged:
        raise ApiError(400, "The order is empty")
    return merged


def get_order(conn, order_id):
    order = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    if order is None:
        raise ApiError(404, "Order not found")
    lines = conn.execute("SELECT * FROM order_lines WHERE order_id = ?", (order_id,))
    return {**dict(order), "lines": [dict(line) for line in lines]}


def list_orders(conn, customer_id):
    rows = conn.execute("SELECT * FROM orders WHERE customer_id = ? ORDER BY id DESC", (customer_id,))
    return [dict(row) for row in rows]


def place_order(conn, gateway, customer_id, items, now, coupon=None):
    merged = merge_items(items)
    code = coupon.strip().upper() if coupon else None
    with transaction(conn):
        prices = {product_id: get_product(conn, product_id)["price_cents"] for product_id in merged}
        total = sum(prices[product_id] * quantity for product_id, quantity in merged.items())
        if code:
            total = coupons.redeem(conn, code, total, now)
        order_id = conn.execute(
            "INSERT INTO orders (customer_id, status, total_cents, created_at, coupon_code) VALUES (?, 'pending', ?, ?, ?)",
            (customer_id, total, now, code),
        ).lastrowid
        for product_id, quantity in merged.items():
            take_stock(conn, product_id, quantity)
            conn.execute(
                "INSERT INTO order_lines VALUES (?, ?, ?, ?)", (order_id, product_id, quantity, prices[product_id])
            )
    return charge_order(conn, gateway, order_id)


def charge_order(conn, gateway, order_id):
    """Charges a pending order outside any transaction, because the gateway can take seconds."""
    order = get_order(conn, order_id)
    try:
        payment_id = gateway.charge(order["total_cents"], reference=f"order-{order_id}")
    except PaymentError as error:
        with transaction(conn):
            conn.execute("UPDATE orders SET status = 'failed' WHERE id = ?", (order_id,))
            for line in order["lines"]:
                return_stock(conn, line["product_id"], line["quantity"])
            if order["coupon_code"]:
                coupons.give_back(conn, order["coupon_code"])
        raise ApiError(402, str(error)) from error
    conn.execute("UPDATE orders SET status = 'paid', payment_id = ? WHERE id = ?", (payment_id, order_id))
    return get_order(conn, order_id)


def cancel_order(conn, gateway, order_id):
    """Cancels a paid order: the customer gets the money back and the goods go on sale again."""
    with transaction(conn):
        order = get_order(conn, order_id)
        if order["status"] != "paid":
            raise ApiError(409, "Only a paid order can be cancelled")
        conn.execute("UPDATE orders SET status = 'cancelled' WHERE id = ?", (order_id,))
        for line in order["lines"]:
            return_stock(conn, line["product_id"], line["quantity"])
        try:
            gateway.refund(order["payment_id"], order["total_cents"])
        except PaymentError as error:
            raise ApiError(502, str(error)) from error
    return {"cancelled": order_id}
