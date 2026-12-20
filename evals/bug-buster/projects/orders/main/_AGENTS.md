# orders

The order service of a small web shop. Python 3.9+, standard library only, SQLite.

- `orders/api.py` is the only way in. It checks the customer, staff access, and the type and range of every field before a
  handler runs. The web server in front of it parses requests and signs customers in.
- Money is in whole cents. Times are Unix timestamps in seconds.
- Stock is taken when an order is placed, and put back when the order does not go through.
- The payment gateway pays money out to the customer's card when it is asked to charge a negative amount.
- Run the tests with `python -m unittest`.
