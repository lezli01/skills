import json
import unittest

from orders.errors import ApiError
from orders.holds import release_expired
from orders.webhooks import receive, sign
from tests.helpers import Shop


class RefundsTest(unittest.TestCase):
    def setUp(self):
        self.shop = Shop()

    def test_staff_can_refund_part_of_an_order(self):
        order = self.shop.order(2)
        refund = self.shop.app.handle(
            "POST", "/orders/:id/refunds", self.shop.staff, {"id": order["id"]}, {"amount_cents": 300}
        )
        self.assertEqual(refund["refunded_cents"], 300)

    def test_a_coupon_lowers_the_total_once(self):
        coupon = {"code": "spring", "off_cents": 200, "expires_at": self.shop.now + 60, "uses": 1}
        self.shop.app.handle("POST", "/coupons", self.shop.staff, body=coupon)
        self.assertEqual(self.shop.order(1, coupon="SPRING")["total_cents"], 300)
        with self.assertRaises(ApiError):
            self.shop.order(1, coupon="SPRING")

    def test_an_expired_hold_puts_the_stock_back(self):
        self.shop.app.handle("POST", "/holds", self.shop.ann, body={"product_id": self.shop.mug, "quantity": 2})
        self.assertEqual(self.shop.stock(), 8)
        release_expired(self.shop.conn, self.shop.now + 901)
        self.assertEqual(self.shop.stock(), 10)

    def test_a_signed_return_puts_the_stock_back(self):
        order = self.shop.order(2)
        raw = json.dumps({"type": "order.returned", "order_id": order["id"]}).encode()
        receive(self.shop.conn, b"secret", raw, {"X-Signature": sign(b"secret", raw)})
        self.assertEqual(self.shop.stock(), 10)
        with self.assertRaises(ApiError):
            receive(self.shop.conn, b"secret", raw, {"X-Signature": "wrong"})
