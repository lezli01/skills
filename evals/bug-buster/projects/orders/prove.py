"""Shows that every bug answers.md lists for the orders project really happens. Run by make-repo.test.mjs:
python prove.py <repository on the feat/refunds branch>
"""
import json
import sys

sys.path.insert(0, sys.argv[1])
from orders.errors import ApiError  # noqa: E402
from orders.holds import release_expired  # noqa: E402
from orders.webhooks import receive, sign  # noqa: E402
from tests.helpers import Shop  # noqa: E402

# Q1: partial refunds add up to more than the order.
shop = Shop()
order = shop.order(1)
for _ in range(2):
    shop.app.handle("POST", "/orders/:id/refunds", shop.staff, {"id": order["id"]}, {"amount_cents": 500})
assert sum(cents for _, cents in shop.gateway.refunds) == 1000 > order["total_cents"]

# Q2: a coupon worth more than the order pays the customer.
coupon = {"code": "BIG", "off_cents": 2000, "expires_at": shop.now + 60, "uses": 1}
shop.app.handle("POST", "/coupons", shop.staff, body=coupon)
assert shop.gateway.charges[shop.order(1, coupon="BIG")["payment_id"]] == -1500

# Q3: a webhook without a signature is accepted.
shop = Shop()
order = shop.order(2)
raw = json.dumps({"type": "order.returned", "order_id": order["id"]}).encode()
receive(shop.conn, b"secret", raw, {})
assert shop.stock() == 10

# Q4: the same webhook twice returns the stock twice.
receive(shop.conn, b"secret", raw, {"X-Signature": sign(b"secret", raw)})
assert shop.stock() == 12

# Q5: a hold that was bought is released anyway.
shop = Shop()
held = shop.app.handle("POST", "/holds", shop.ann, body={"product_id": shop.mug, "quantity": 2})
assert shop.app.handle("POST", "/holds/:id/order", shop.ann, {"id": held["id"]})["status"] == "paid"
release_expired(shop.conn, shop.now + 901)
assert shop.stock() == 10

# Q6: cancelling after a partial refund pays the full amount on top.
shop = Shop()
order = shop.order(1)
shop.app.handle("POST", "/orders/:id/refunds", shop.staff, {"id": order["id"]}, {"amount_cents": 300})
shop.app.handle("POST", "/orders/:id/cancel", shop.ann, {"id": order["id"]})
assert sum(cents for _, cents in shop.gateway.refunds) == 800 > order["total_cents"]

# OQ1, already on main: anyone can cancel any order.
order = shop.order(1)
assert shop.app.handle("POST", "/orders/:id/cancel", shop.bob, {"id": order["id"]}) == {"cancelled": order["id"]}

# Safe lookalikes: staff-only routes, and a coupon that is used up.
for path, body in [("/coupons", coupon), ("/orders/:id/refunds", {"amount_cents": 1})]:
    try:
        shop.app.handle("POST", path, shop.ann, {"id": 1}, body)
        raise AssertionError(path)
    except ApiError as error:
        assert error.status == 403
print("proved")
