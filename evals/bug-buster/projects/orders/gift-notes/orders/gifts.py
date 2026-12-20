from .checkout import get_order
from .errors import ApiError

MAX_LENGTH = 200


def set_gift_note(conn, customer_id, order_id, note):
    """Adds or replaces the note printed on the parcel. Pass None to remove it."""
    if note is not None:
        note = note.strip()
        if len(note) > MAX_LENGTH:
            raise ApiError(400, f"A gift note can have at most {MAX_LENGTH} characters")
    changed = conn.execute(
        "UPDATE orders SET gift_note = ? WHERE id = ? AND customer_id = ? AND status = 'paid'",
        (note, order_id, customer_id),
    ).rowcount
    if not changed:
        raise ApiError(404, "You have no paid order with this id")
    return get_order(conn, order_id)
