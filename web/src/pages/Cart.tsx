import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { useCart } from '../CartContext';
import { EmptyState, Money, ProductImage } from '../components/UI';

export default function CartPage() {
  const { lines, setQuantity, remove, subtotalCents } = useCart();
  const { user } = useAuth();
  // Matches the server: free from ₹999, otherwise ₹49.
  const shipping = subtotalCents >= 99_900 ? 0 : 4_900;

  if (lines.length === 0) {
    return (
      <EmptyState title="Your cart is empty">
        <Link to="/">Find something from the shops</Link>.
      </EmptyState>
    );
  }

  return (
    <div className="stack">
      <h1>Your cart</h1>
      <div className="cart-layout">
        <div className="panel cart-lines">
          {lines.map((line) => (
            <div className="cart-line" key={line.product.id}>
              <ProductImage src={line.product.imageUrl} alt={line.product.name} className="cart-thumb" />
              <div className="cart-line-info">
                <Link to={`/product/${line.product.id}`}>{line.product.name}</Link>
                <span className="muted small">
                  {line.product.vendorName} · <Money cents={line.product.priceCents} /> each
                </span>
                <span className="muted small">{line.product.stock} available</span>
              </div>
              <div className="qty">
                <button onClick={() => setQuantity(line.product.id, line.quantity - 1)} aria-label="Decrease">
                  −
                </button>
                <span>{line.quantity}</span>
                <button
                  onClick={() => setQuantity(line.product.id, line.quantity + 1)}
                  aria-label="Increase"
                  disabled={line.quantity >= line.product.stock}
                >
                  +
                </button>
              </div>
              <strong className="cart-line-total">
                <Money cents={line.product.priceCents * line.quantity} />
              </strong>
              <button className="link-btn" onClick={() => remove(line.product.id)}>
                Remove
              </button>
            </div>
          ))}
        </div>

        <aside className="panel summary">
          <h3>Summary</h3>
          <div className="summary-row">
            <span>Subtotal</span>
            <Money cents={subtotalCents} />
          </div>
          <div className="summary-row">
            <span>Shipping</span>
            <span>{shipping === 0 ? 'Free' : <Money cents={shipping} />}</span>
          </div>
          {shipping > 0 && (
            <p className="muted small">
              Free delivery from <Money cents={99_900} />.
            </p>
          )}
          <div className="summary-row total">
            <span>Total</span>
            <Money cents={subtotalCents + shipping} />
          </div>
          {user ? (
            <Link to="/checkout" className="btn btn-primary btn-full">
              Checkout
            </Link>
          ) : (
            <Link to="/login?next=/checkout" className="btn btn-primary btn-full">
              Sign in to checkout
            </Link>
          )}
          <Link to="/" className="btn btn-ghost btn-full">
            Keep shopping
          </Link>
          <p className="muted small">
            Items ship from {new Set(lines.map((l) => l.product.vendorId)).size} shop
            {new Set(lines.map((l) => l.product.vendorId)).size === 1 ? '' : 's'}.
          </p>
        </aside>
      </div>
    </div>
  );
}
