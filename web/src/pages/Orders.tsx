import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, date, type PaymentMethods } from '../api';
import { Badge, EmptyState, ErrorNote, Loader, Money, Notice, ProductImage } from '../components/UI';
import type { Order } from '../types';

export default function Orders() {
  const [params] = useSearchParams();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [methods, setMethods] = useState<PaymentMethods>({ card: false, cod: true });
  const placed = params.get('placed');

  const load = useCallback(() => {
    setLoading(true);
    api<{ orders: Order[] }>('/orders/my')
      .then((r) => setOrders(r.orders))
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    api<PaymentMethods>('/orders/payment-methods')
      .then(setMethods)
      .catch(() => setMethods({ card: false, cod: true }));
  }, []);

  async function pay(order: Order) {
    setError('');
    try {
      const result = await api<{ order?: Order; checkoutUrl?: string }>(`/orders/${order.id}/pay`, { method: 'POST' });
      if (result.checkoutUrl) {
        window.location.assign(result.checkoutUrl);
        return;
      }
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function cancel(order: Order) {
    setError('');
    try {
      const result = await api<{ order: Order }>(`/orders/${order.id}/cancel`, { method: 'POST' });
      setOrders((current) => current.map((o) => (o.id === result.order.id ? result.order : o)));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (loading) return <Loader label="Loading your orders" />;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Your purchases</span>
          <h1>My orders</h1>
        </div>
      </div>
      {placed && <Notice tone="success">Order placed. The shops will ship their own lines.</Notice>}
      {error && <ErrorNote message={error} />}

      {orders.length === 0 ? (
        <EmptyState title="No orders yet">
          <Link to="/">Browse the shops</Link> and add something you like.
        </EmptyState>
      ) : (
        <div className="stack">
          {orders.map((order) => (
            <article className="panel order-card" key={order.id}>
              <div className="order-head">
                <div>
                  <strong>Order #{order.id.slice(0, 8)}</strong>
                  <span className="muted small"> · {date(order.createdAt)}</span>
                </div>
                <Badge value={order.status} />
              </div>
              <div className="order-items">
                {order.items.map((item) => (
                  <div className="order-line" key={item.id}>
                    <ProductImage src={item.imageUrl} alt={item.productName} className="cart-thumb" />
                    <div>
                      <span>{item.productName}</span>
                      <span className="muted small">
                        {item.vendorName} · {item.quantity} × <Money cents={item.unitPriceCents} />
                      </span>
                    </div>
                    <Badge value={item.fulfillmentStatus} />
                  </div>
                ))}
              </div>
              <div className="order-foot">
                <span className="muted small">
                  Ships to {order.shipping.name}, {order.shipping.city} ·{' '}
                  {order.paymentMethod === 'card' ? 'Paid online' : 'Cash on delivery'}
                  {order.status === 'pending' && order.paymentMethod === 'card' && ' (waiting for payment)'}
                </span>
                <div className="row-actions">
                  {(order.status === 'pending' || order.status === 'paid') && (
                    <button className="btn btn-small" onClick={() => cancel(order)}>
                      Cancel order
                    </button>
                  )}
                  {order.status === 'pending' && order.paymentMethod === 'card' && methods.card && (
                    <button className="btn btn-small btn-primary" onClick={() => pay(order)}>
                      Pay now
                    </button>
                  )}
                  <strong>
                    <Money cents={order.totalCents} />
                  </strong>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
