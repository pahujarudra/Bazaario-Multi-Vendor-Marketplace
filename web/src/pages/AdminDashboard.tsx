import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, date, money } from '../api';
import { Badge, ErrorNote, Loader, Money, Notice, ProductImage } from '../components/UI';
import type { AdminStats, Order, Product, Role, User, Vendor, VendorStatus } from '../types';

type Tab = 'overview' | 'vendors' | 'products' | 'orders' | 'users';

interface Counts {
  pending?: number;
  approved?: number;
  suspended?: number;
  active?: number;
  draft?: number;
  archived?: number;
}

export default function AdminDashboard() {
  const [tab, setTab] = useState<Tab>('overview');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [vendorCounts, setVendorCounts] = useState<Counts>({});
  const [productCounts, setProductCounts] = useState<Counts>({});
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [statsResult, vendorResult, productResult, countResult, userResult] = await Promise.all([
        api<{ stats: AdminStats }>('/orders/admin/stats'),
        api<{ vendors: Vendor[]; counts: Counts }>('/vendors/admin/all'),
        api<{ products: Product[] }>('/catalog/admin/products'),
        api<{ counts: Counts }>('/catalog/admin/summary'),
        api<{ users: User[] }>('/auth/users'),
      ]);
      setStats(statsResult.stats);
      setVendors(vendorResult.vendors);
      setVendorCounts(vendorResult.counts);
      setProducts(productResult.products);
      setProductCounts(countResult.counts);
      setUsers(userResult.users);

      const orderResult = await api<{ orders: Order[] }>('/orders/admin/orders');
      setOrders(orderResult.orders);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function flash(message: string) {
    setNotice(message);
    setTimeout(() => setNotice(''), 3000);
  }

  async function setVendorStatus(vendor: Vendor, status: VendorStatus) {
    try {
      await api(`/vendors/admin/${vendor.id}/status`, { method: 'PATCH', body: { status } });
      flash(`${vendor.name} is now ${status}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setProductStatus(product: Product, status: string) {
    try {
      await api(`/catalog/admin/products/${product.id}/status`, { method: 'PATCH', body: { status } });
      flash(`Listing ${status}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setOrderStatus(order: Order, status: string) {
    try {
      await api(`/orders/admin/orders/${order.id}/status`, { method: 'PATCH', body: { status } });
      flash(`Order marked ${status}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setUserRole(user: User, role: Role) {
    try {
      await api(`/auth/users/${user.id}/role`, { method: 'PATCH', body: { role } });
      flash(`${user.name} is now ${role}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (loading && !stats) return <Loader label="Loading the marketplace console" />;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Marketplace control room</span>
          <h1>Admin console</h1>
          <p className="muted">Approve sellers, moderate listings, and follow every order.</p>
        </div>
        <button className="btn" onClick={load}>
          Refresh data
        </button>
      </div>

      {error && <ErrorNote message={error} onRetry={load} />}
      {notice && <Notice tone="success">{notice}</Notice>}

      <div className="tabs">
        {(['overview', 'vendors', 'products', 'orders', 'users'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'vendors' && (vendorCounts.pending ?? 0) > 0 && (
              <span className="tab-dot">{vendorCounts.pending}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'overview' && stats && (
        <div className="stack">
          <div className="stat-grid">
            <div className="stat">
              <span>Gross revenue</span>
              <strong>{money(stats.revenueCents)}</strong>
              <small>All non-cancelled orders</small>
            </div>
            <div className="stat">
              <span>Orders</span>
              <strong>{stats.orders}</strong>
              <small>{stats.openOrders} open</small>
            </div>
            <div className="stat">
              <span>Customers</span>
              <strong>{stats.customers}</strong>
              <small>{users.length} registered accounts</small>
            </div>
            <div className="stat">
              <span>Shops</span>
              <strong>{vendorCounts.approved ?? 0}</strong>
              <small>{vendorCounts.pending ?? 0} waiting for approval</small>
            </div>
          </div>

          <div className="two-panels">
            <div className="panel">
              <h3>Top shops</h3>
              {stats.topVendors.length === 0 ? (
                <p className="muted">No sales yet.</p>
              ) : (
                <ol className="rank-list">
                  {stats.topVendors.map((v) => (
                    <li key={v.vendorId}>
                      <span>{v.vendorName}</span>
                      <span className="muted small">{v.units} units</span>
                      <strong>
                        <Money cents={v.revenueCents} />
                      </strong>
                    </li>
                  ))}
                </ol>
              )}
            </div>
            <div className="panel">
              <h3>Needs attention</h3>
              <div className="checklist">
                <div>
                  <span>Pending shop approvals</span>
                  <strong>{vendorCounts.pending ?? 0}</strong>
                </div>
                <div>
                  <span>Active listings</span>
                  <strong>{productCounts.active ?? 0}</strong>
                </div>
                <div>
                  <span>Draft listings</span>
                  <strong>{productCounts.draft ?? 0}</strong>
                </div>
                <div>
                  <span>Open orders</span>
                  <strong>{stats.openOrders}</strong>
                </div>
              </div>
              <button className="btn btn-small" onClick={() => setTab('vendors')}>
                Review shops →
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'vendors' && (
        <div className="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>Shop</th>
                <th>Status</th>
                <th>Created</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {vendors.map((vendor) => (
                <tr key={vendor.id}>
                  <td>
                    <div className="table-product">
                      <ProductImage src={vendor.logoUrl} alt={vendor.name} />
                      <div>
                        <Link to={`/shops/${vendor.slug}`}>
                          <strong>{vendor.name}</strong>
                        </Link>
                        <span className="muted small">{vendor.description || 'No description'}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <Badge value={vendor.status} />
                  </td>
                  <td className="muted small">{vendor.createdAt ? date(vendor.createdAt) : '—'}</td>
                  <td>
                    <div className="row-actions">
                      {vendor.status !== 'approved' && (
                        <button className="btn btn-small btn-primary" onClick={() => setVendorStatus(vendor, 'approved')}>
                          Approve
                        </button>
                      )}
                      {vendor.status !== 'suspended' && (
                        <button className="btn btn-small danger" onClick={() => setVendorStatus(vendor, 'suspended')}>
                          Suspend
                        </button>
                      )}
                      {vendor.status === 'suspended' && (
                        <button className="btn btn-small" onClick={() => setVendorStatus(vendor, 'pending')}>
                          Back to review
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {vendors.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted center">
                    No shops yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'products' && (
        <div className="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>Listing</th>
                <th>Shop</th>
                <th>Price</th>
                <th>Stock</th>
                <th>Status</th>
                <th>Moderate</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.id}>
                  <td>
                    <div className="table-product">
                      <ProductImage src={product.imageUrl} alt={product.name} />
                      <div>
                        <strong>{product.name}</strong>
                        <span className="muted small">{product.category}</span>
                      </div>
                    </div>
                  </td>
                  <td className="muted small">{product.vendorName}</td>
                  <td>
                    <Money cents={product.priceCents} />
                  </td>
                  <td>{product.stock}</td>
                  <td>
                    <Badge value={product.status} />
                  </td>
                  <td>
                    <select value={product.status} onChange={(e) => setProductStatus(product, e.target.value)}>
                      <option value="active">Active</option>
                      <option value="draft">Draft</option>
                      <option value="archived">Archived</option>
                    </select>
                  </td>
                </tr>
              ))}
              {products.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted center">
                    No listings yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'orders' && (
        <div className="stack">
          {orders.map((order) => (
            <article className="panel order-card" key={order.id}>
              <div className="order-head">
                <div>
                  <strong>#{order.id.slice(0, 8)}</strong>
                  <span className="muted small">
                    {' '}
                    · {date(order.createdAt)} · {order.customerName || order.shipping.name}
                  </span>
                </div>
                <div className="row-actions">
                  <Badge value={order.status} />
                  <strong>
                    <Money cents={order.totalCents} />
                  </strong>
                  <select value={order.status} onChange={(e) => setOrderStatus(order, e.target.value)}>
                    {['pending', 'paid', 'shipped', 'delivered', 'cancelled'].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <details>
                <summary className="muted small">
                  {order.items.length} lines · ships to {order.shipping.address}, {order.shipping.city}
                </summary>
                <div className="order-items">
                  {order.items.map((item) => (
                    <div className="order-line" key={item.id}>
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
              </details>
            </article>
          ))}
          {orders.length === 0 && <div className="panel muted">No orders yet.</div>}
        </div>
      )}

      {tab === 'users' && (
        <div className="panel table-wrap">
          <table>
            <thead>
              <tr>
                <th>User</th>
                <th>Email</th>
                <th>Role</th>
                <th>Since</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <strong>{user.name}</strong>
                  </td>
                  <td className="muted small">{user.email}</td>
                  <td>
                    <select value={user.role} onChange={(e) => setUserRole(user, e.target.value as Role)}>
                      <option value="customer">customer</option>
                      <option value="vendor">vendor</option>
                      <option value="admin">admin</option>
                    </select>
                  </td>
                  <td className="muted small">{user.createdAt ? date(user.createdAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
