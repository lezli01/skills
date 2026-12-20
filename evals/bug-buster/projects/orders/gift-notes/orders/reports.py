import csv
import io


def sales_by_product(conn, since, until):
    """Paid sales from `since` up to, but not including, `until`."""
    rows = conn.execute(
        """SELECT p.id, p.name, SUM(l.quantity) AS units, SUM(l.quantity * l.price_cents) AS cents
           FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN products p ON p.id = l.product_id
           WHERE o.status = 'paid' AND o.created_at >= ? AND o.created_at < ?
           GROUP BY p.id ORDER BY cents DESC, p.id""",
        (since, until),
    )
    return [dict(row) for row in rows]


def sales_csv(conn, since, until):
    """The sales report as a spreadsheet file, with the average price per unit."""
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["product", "units", "total_cents", "average_cents"])
    for row in sales_by_product(conn, since, until):
        writer.writerow([row["name"], row["units"], row["cents"], round(row["cents"] / row["units"])])
    return out.getvalue()
