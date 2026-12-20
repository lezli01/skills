import sqlite3

from .errors import ApiError


def add_customer(conn, email, is_staff=False):
    try:
        return conn.execute(
            "INSERT INTO customers (email, is_staff) VALUES (?, ?)", (email.strip().lower(), int(is_staff))
        ).lastrowid
    except sqlite3.IntegrityError:
        raise ApiError(409, "This email is already in use") from None


def get_customer(conn, customer_id):
    return conn.execute("SELECT * FROM customers WHERE id = ?", (customer_id,)).fetchone()
