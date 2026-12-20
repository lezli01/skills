import unittest

from orders.errors import ApiError
from tests.helpers import Shop


class OrdersTest(unittest.TestCase):
    def setUp(self):
        self.shop = Shop()

    def test_an_order_takes_stock_and_charges_the_total(self):
        order = self.shop.order(2)
        self.assertEqual((order["status"], order["total_cents"]), ("paid", 1000))
        self.assertEqual(self.shop.stock(), 8)

    def test_a_declined_card_puts_the_stock_back(self):
        self.shop.gateway.refuse = True
        with self.assertRaises(ApiError) as caught:
            self.shop.order(2)
        self.assertEqual(caught.exception.status, 402)
        self.assertEqual(self.shop.stock(), 10)

    def test_more_than_the_stock_is_refused(self):
        with self.assertRaises(ApiError):
            self.shop.order(11)
        self.assertEqual(self.shop.stock(), 10)
