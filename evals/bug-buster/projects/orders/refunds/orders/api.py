import time
from dataclasses import dataclass, field
from typing import Callable

from . import catalog, checkout, coupons, customers, holds, refunds, reports
from .errors import ApiError

MAX_INT = 10_000_000_000


@dataclass
class Route:
    handler: Callable
    staff: bool = False
    # Required body fields and optional query parameters, with their types. Path ids are always checked.
    body: dict = field(default_factory=dict)
    query: dict = field(default_factory=dict)


def is_valid(value, kind):
    if kind is int:
        return type(value) is int and 0 <= value <= MAX_INT
    if kind is str:
        return isinstance(value, str) and value.strip() != ""
    if kind is list:
        return isinstance(value, list) and all(isinstance(item, dict) for item in value)
    return isinstance(value, kind)


class App:
    def __init__(self, conn, gateway, clock=lambda: int(time.time())):
        self.conn = conn
        self.gateway = gateway
        self.clock = clock

    def handle(self, method, path, customer_id, params=None, body=None):
        params, body = params or {}, body or {}
        route = ROUTES.get((method, path))
        if route is None:
            raise ApiError(404, "No such route")
        customer = customers.get_customer(self.conn, customer_id)
        if customer is None:
            raise ApiError(401, "Sign in first")
        if route.staff and not customer["is_staff"]:
            raise ApiError(403, "Staff only")
        if ":id" in path and not is_valid(params.get("id"), int):
            raise ApiError(400, "id must be a number")
        for name, kind in route.body.items():
            if not is_valid(body.get(name), kind):
                raise ApiError(400, f"{name} is missing or not valid")
        for name, kind in route.query.items():
            if params.get(name) is not None and not is_valid(params[name], kind):
                raise ApiError(400, f"{name} is not valid")
        return route.handler(self, customer, params, body)


def create_product(app, customer, params, body):
    return {"id": catalog.add_product(app.conn, body["name"], body["price_cents"], body["stock"])}


def place_order(app, customer, params, body):
    coupon = body.get("coupon")
    if coupon is not None and not is_valid(coupon, str):
        raise ApiError(400, "coupon is not valid")
    return checkout.place_order(app.conn, app.gateway, customer["id"], body["items"], app.clock(), coupon)


def create_coupon(app, customer, params, body):
    return coupons.add_coupon(app.conn, body["code"], body["off_cents"], body["expires_at"], body["uses"])


def refund(app, customer, params, body):
    return refunds.refund_order(app.conn, app.gateway, params["id"], body["amount_cents"], app.clock())


def hold(app, customer, params, body):
    return holds.hold(app.conn, customer["id"], body["product_id"], body["quantity"], app.clock())


def buy_hold(app, customer, params, body):
    return holds.buy_hold(app.conn, app.gateway, customer["id"], params["id"], app.clock())


def read_order(app, customer, params, body):
    order = checkout.get_order(app.conn, params["id"])
    if order["customer_id"] != customer["id"] and not customer["is_staff"]:
        raise ApiError(404, "Order not found")
    return order


def sales(app, customer, params, body):
    return reports.sales_by_product(app.conn, params.get("since") or 0, params.get("until") or app.clock())


ROUTES = {
    ("GET", "/products"): Route(
        lambda app, customer, params, body: catalog.list_products(app.conn, params.get("page") or 0), query={"page": int}
    ),
    ("GET", "/products/:id"): Route(lambda app, customer, params, body: catalog.get_product(app.conn, params["id"])),
    ("POST", "/products"): Route(create_product, staff=True, body={"name": str, "price_cents": int, "stock": int}),
    ("GET", "/orders"): Route(lambda app, customer, params, body: checkout.list_orders(app.conn, customer["id"])),
    ("GET", "/orders/:id"): Route(read_order),
    ("POST", "/orders/:id/cancel"): Route(
        lambda app, customer, params, body: checkout.cancel_order(app.conn, app.gateway, params["id"])
    ),
    ("POST", "/orders"): Route(place_order, body={"items": list}),
    ("POST", "/coupons"): Route(
        create_coupon, staff=True, body={"code": str, "off_cents": int, "expires_at": int, "uses": int}
    ),
    ("POST", "/orders/:id/refunds"): Route(refund, staff=True, body={"amount_cents": int}),
    ("POST", "/holds"): Route(hold, body={"product_id": int, "quantity": int}),
    ("POST", "/holds/:id/order"): Route(buy_hold),
    ("GET", "/reports/sales"): Route(sales, staff=True, query={"since": int, "until": int}),
}
