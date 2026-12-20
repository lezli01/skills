from orders.api import App
from orders.customers import add_customer
from orders.db import connect
from orders.gateway import MemoryGateway


class Shop:
    """A shop with a staff member, two customers, and one product with 10 in stock at 5.00."""

    def __init__(self):
        self.now = 1_000_000
        self.conn = connect()
        self.gateway = MemoryGateway()
        self.app = App(self.conn, self.gateway, clock=lambda: self.now)
        self.staff = add_customer(self.conn, "staff@example.com", is_staff=True)
        self.ann = add_customer(self.conn, "ann@example.com")
        self.bob = add_customer(self.conn, "bob@example.com")
        product = {"name": "Mug", "price_cents": 500, "stock": 10}
        self.mug = self.app.handle("POST", "/products", self.staff, body=product)["id"]

    def order(self, quantity=1, customer=None, **body):
        items = [{"product_id": self.mug, "quantity": quantity}]
        return self.app.handle("POST", "/orders", customer or self.ann, body={"items": items, **body})

    def stock(self):
        return self.app.handle("GET", "/products/:id", self.ann, {"id": self.mug})["stock"]
