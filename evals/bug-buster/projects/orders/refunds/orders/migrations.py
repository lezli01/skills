# Each entry runs once, in order, in its own transaction. Only ever append.
MIGRATIONS = [
    [
        """CREATE TABLE customers (
            id INTEGER PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            is_staff INTEGER NOT NULL DEFAULT 0
        )""",
        """CREATE TABLE products (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            price_cents INTEGER NOT NULL CHECK (price_cents > 0),
            stock INTEGER NOT NULL CHECK (stock >= 0)
        )""",
        """CREATE TABLE orders (
            id INTEGER PRIMARY KEY,
            customer_id INTEGER NOT NULL REFERENCES customers (id),
            status TEXT NOT NULL,
            total_cents INTEGER NOT NULL,
            payment_id TEXT,
            created_at INTEGER NOT NULL
        )""",
        """CREATE TABLE order_lines (
            order_id INTEGER NOT NULL REFERENCES orders (id),
            product_id INTEGER NOT NULL REFERENCES products (id),
            quantity INTEGER NOT NULL CHECK (quantity > 0),
            price_cents INTEGER NOT NULL,
            PRIMARY KEY (order_id, product_id)
        )""",
    ],
    [
        """CREATE TABLE coupons (
            code TEXT PRIMARY KEY,
            off_cents INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            uses_left INTEGER NOT NULL
        )""",
        "ALTER TABLE orders ADD COLUMN coupon_code TEXT REFERENCES coupons (code)",
        """CREATE TABLE refunds (
            id INTEGER PRIMARY KEY,
            order_id INTEGER NOT NULL REFERENCES orders (id),
            amount_cents INTEGER NOT NULL,
            created_at INTEGER NOT NULL
        )""",
        """CREATE TABLE holds (
            id INTEGER PRIMARY KEY,
            customer_id INTEGER NOT NULL REFERENCES customers (id),
            product_id INTEGER NOT NULL REFERENCES products (id),
            quantity INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            order_id INTEGER REFERENCES orders (id)
        )""",
    ],
]
