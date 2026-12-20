import unittest

from orders.errors import ApiError
from tests.helpers import Shop


class GiftNotesTest(unittest.TestCase):
    def setUp(self):
        self.shop = Shop()

    def test_only_the_buyer_can_change_the_note(self):
        params = {"id": self.shop.order()["id"]}
        changed = self.shop.app.handle("PUT", "/orders/:id/gift-note", self.shop.ann, params, {"note": " Enjoy! "})
        self.assertEqual(changed["gift_note"], "Enjoy!")
        with self.assertRaises(ApiError):
            self.shop.app.handle("PUT", "/orders/:id/gift-note", self.shop.bob, params, {"note": "Mine"})
        self.assertIsNone(
            self.shop.app.handle("DELETE", "/orders/:id/gift-note", self.shop.ann, params)["gift_note"]
        )

    def test_search_treats_wildcards_as_text(self):
        product = {"name": "100% wool_hat", "price_cents": 900, "stock": 1}
        self.shop.app.handle("POST", "/products", self.shop.staff, body=product)
        for text, found in [("%", 1), ("_", 1), ("MUG", 1), ("o", 1), ("\\", 0), ("x", 0)]:
            rows = self.shop.app.handle("GET", "/products/search", self.shop.ann, {"text": text})
            self.assertEqual(len(rows), found, text)
        with self.assertRaises(ApiError):
            self.shop.app.handle("GET", "/products/search", self.shop.ann, {"text": "a", "sort": "id; --"})

    def test_the_sales_file_is_for_staff(self):
        self.shop.order(2)
        self.shop.now += 1
        report = self.shop.app.handle("GET", "/reports/sales.csv", self.shop.staff)
        self.assertEqual(report["content"].splitlines()[1], "Mug,2,1000,500")
        with self.assertRaises(ApiError):
            self.shop.app.handle("GET", "/reports/sales.csv", self.shop.ann)
