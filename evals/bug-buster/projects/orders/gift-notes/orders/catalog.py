from .errors import ApiError

PAGE_SIZE = 20
SORT_COLUMNS = {"name": "name COLLATE NOCASE", "price": "price_cents", "newest": "id DESC"}


def add_product(conn, name, price_cents, stock):
    if price_cents == 0:
        raise ApiError(400, "price_cents must be more than 0")
    return conn.execute(
        "INSERT INTO products (name, price_cents, stock) VALUES (?, ?, ?)", (name.strip(), price_cents, stock)
    ).lastrowid


def get_product(conn, product_id):
    product = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if product is None:
        raise ApiError(404, "Product not found")
    return dict(product)


def list_products(conn, page=0):
    rows = conn.execute("SELECT * FROM products ORDER BY id LIMIT ? OFFSET ?", (PAGE_SIZE, page * PAGE_SIZE))
    return [dict(row) for row in rows]


def search_products(conn, text, sort="name", page=0):
    """Products whose name contains the text. Case is ignored for A to Z."""
    if sort not in SORT_COLUMNS:
        raise ApiError(400, f"sort must be one of {', '.join(SORT_COLUMNS)}")
    pattern = text.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = conn.execute(
        f"SELECT * FROM products WHERE name LIKE ? ESCAPE '\\' ORDER BY {SORT_COLUMNS[sort]}, id LIMIT ? OFFSET ?",
        (f"%{pattern}%", PAGE_SIZE, page * PAGE_SIZE),
    )
    return [dict(row) for row in rows]


def take_stock(conn, product_id, quantity):
    """Call inside a transaction."""
    taken = conn.execute(
        "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?", (quantity, product_id, quantity)
    ).rowcount
    if not taken:
        raise ApiError(409, "Not enough stock")


def return_stock(conn, product_id, quantity):
    conn.execute("UPDATE products SET stock = stock + ? WHERE id = ?", (quantity, product_id))
