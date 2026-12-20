import sqlite3

from .errors import ApiError


def add_coupon(conn, code, off_cents, expires_at, uses):
    try:
        conn.execute("INSERT INTO coupons VALUES (?, ?, ?, ?)", (code.strip().upper(), off_cents, expires_at, uses))
    except sqlite3.IntegrityError:
        raise ApiError(409, "This code already exists") from None
    return {"code": code.strip().upper()}


def redeem(conn, code, total_cents, now):
    """Uses the coupon once and returns the new total. Call inside a transaction."""
    used = conn.execute(
        "UPDATE coupons SET uses_left = uses_left - 1 WHERE code = ? AND uses_left > 0 AND expires_at > ?", (code, now)
    ).rowcount
    if not used:
        raise ApiError(400, "This coupon is not valid")
    off = conn.execute("SELECT off_cents FROM coupons WHERE code = ?", (code,)).fetchone()[0]
    return total_cents - off


def give_back(conn, code):
    conn.execute("UPDATE coupons SET uses_left = uses_left + 1 WHERE code = ?", (code,))
