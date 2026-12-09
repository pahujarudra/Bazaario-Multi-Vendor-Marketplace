import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, type PaymentMethods } from '../api';
import { useAuth } from '../AuthContext';
import { useCart } from '../CartContext';
import { EmptyState, ErrorNote, Money, ProductImage } from '../components/UI';
import type { Order } from '../types';

export default function Checkout() {
  const { user } = useAuth();
  const { lines, subtotalCents, clear } = useCart();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState({
    shippingName: user?.name ?? '',
    shippingAddress: '',
    shippingCity: '',
    shippingZip: '',
    paymentMethod: 'cod' as 'card' | 'cod',
  });
  const [methods, setMethods] = useState<PaymentMethods>({ card: false, cod: true });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Matches the server: free from ₹999, otherwise ₹49.
  const shipping = subtotalCents >= 99_900 ? 0 : 4_900;

  useEffect(() => {
    api<PaymentMethods>('/orders/payment-methods')
      .then((result) => {
        setMethods(result);
        if (result.card) setForm((current) => ({ ...current, paymentMethod: 'card' }));
      })
      .catch(() => setMethods({ card: false, cod: true }));
  }, []);

  if (lines.length === 0) {
    return (
      <EmptyState title="Nothing to check out">
        <Link to="/">Browse the marketplace</Link>.
      </EmptyState>
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ order: Order; checkoutUrl?: string }>('/orders', {
        method: 'POST',
        body: {
          ...form,
          items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
        },
      });
      clear();
      if (result.checkoutUrl) {
        window.location.assign(result.checkoutUrl);
        return;
      }
      navigate(`/orders?placed=${result.order.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <h1>Checkout</h1>
      <form className="cart-layout" onSubmit={submit}>
        <div className="panel stack">
          <h3>Delivery</h3>
          {error && <ErrorNote message={error} />}
          <label>
            Full name
            <input
              value={form.shippingName}
              onChange={(e) => setForm({ ...form, shippingName: e.target.value })}
              required
            />
          </label>
          <label>
            Street address
            <input
              value={form.shippingAddress}
              onChange={(e) => setForm({ ...form, shippingAddress: e.target.value })}
              required
              minLength={5}
            />
          </label>
          <div className="two-col">
            <label>
              City
              <input
                value={form.shippingCity}
                onChange={(e) => setForm({ ...form, shippingCity: e.target.value })}
                required
              />
            </label>
            <label>
              ZIP / postal code
              <input
                value={form.shippingZip}
                onChange={(e) => setForm({ ...form, shippingZip: e.target.value })}
                required
              />
            </label>
          </div>

          <h3>Payment</h3>
          {params.get('payment') === 'cancelled' && (
            <ErrorNote message="The payment was cancelled. Your order is waiting: open Orders to pay it." />
          )}
          <div className="role-picker">
            {methods.card && (
              <button
                type="button"
                className={form.paymentMethod === 'card' ? 'active' : ''}
                onClick={() => setForm({ ...form, paymentMethod: 'card' })}
              >
                <strong>Pay online</strong>
                <span>Pay by UPI, card or netbanking on Razorpay's secure page. The order turns paid when Razorpay confirms it.</span>
              </button>
            )}
            <button
              type="button"
              className={form.paymentMethod === 'cod' ? 'active' : ''}
              onClick={() => setForm({ ...form, paymentMethod: 'cod' })}
            >
              <strong>Cash on delivery</strong>
              <span>You pay the shop on delivery. The order stays pending until the shop confirms the cash.</span>
            </button>
          </div>
          {!methods.card && (
            <p className="muted small">
              Online payments are off because this site has no Razorpay keys yet. Add RAZORPAY_KEY_ID and
              RAZORPAY_KEY_SECRET to turn them on.
            </p>
          )}
        </div>

        <aside className="panel summary">
          <h3>Your order</h3>
          <div className="checkout-lines">
            {lines.map((line) => (
              <div key={line.product.id} className="checkout-line">
                <ProductImage src={line.product.imageUrl} alt={line.product.name} className="cart-thumb" />
                <div>
                  <span>{line.product.name}</span>
                  <span className="muted small">
                    {line.quantity} × <Money cents={line.product.priceCents} /> · {line.product.vendorName}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="summary-row">
            <span>Subtotal</span>
            <Money cents={subtotalCents} />
          </div>
          <div className="summary-row">
            <span>Shipping</span>
            <span>{shipping === 0 ? 'Free' : <Money cents={shipping} />}</span>
          </div>
          <div className="summary-row total">
            <span>Total</span>
            <Money cents={subtotalCents + shipping} />
          </div>
          <button className="btn btn-primary btn-full" disabled={busy}>
            {busy ? 'Placing order…' : 'Place order'}
          </button>
          <p className="muted small">Stock is reserved before the order is saved.</p>
        </aside>
      </form>
    </div>
  );
}
