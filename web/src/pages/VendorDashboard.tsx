import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, date, money, uploadImage } from '../api';
import { Badge, ErrorNote, Loader, Money, Notice, ProductImage } from '../components/UI';
import type { Product, Vendor, VendorOrder } from '../types';

type Tab = 'overview' | 'shop' | 'products' | 'orders';

interface Stats {
  unitsSold: number;
  revenueCents: number;
  orders: number;
  openItems: number;
}

interface Summary {
  draft: number;
  active: number;
  archived: number;
  totalStock: number;
  inventoryValueCents: number;
}

const emptyForm = {
  name: '',
  description: '',
  price: '',
  stock: '1',
  category: 'General',
  imageUrl: '',
  status: 'active' as 'active' | 'draft',
};

export default function VendorDashboard() {
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [products, setProducts] = useState<Product[]>([]);
  const [vendorOrders, setVendorOrders] = useState<VendorOrder[]>([]);
  const [stats, setStats] = useState<Stats>({ unitsSold: 0, revenueCents: 0, orders: 0, openItems: 0 });
  const [summary, setSummary] = useState<Summary>({
    draft: 0,
    active: 0,
    archived: 0,
    totalStock: 0,
    inventoryValueCents: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [shopForm, setShopForm] = useState({ name: '', description: '', logoUrl: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      let me: Vendor;
      try {
        me = (await api<{ vendor: Vendor }>('/vendors/me')).vendor;
      } catch {
        me = (await api<{ vendor: Vendor }>('/vendors/me', { method: 'POST', body: {} })).vendor;
      }
      setVendor(me);
      setShopForm({ name: me.name, description: me.description, logoUrl: me.logoUrl });

      const [productList, productSummary, orderList, orderStats] = await Promise.all([
        api<{ products: Product[] }>('/catalog/vendor/products'),
        api<{ summary: Summary }>('/catalog/vendor/summary'),
        api<{ orders: VendorOrder[] }>('/orders/vendor'),
        api<{ stats: Stats }>('/orders/vendor/stats'),
      ]);
      setProducts(productList.products);
      setSummary(productSummary.summary);
      setVendorOrders(orderList.orders);
      setStats(orderStats.stats);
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

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setImageFile(null);
    setShowForm(true);
  }

  function openEdit(product: Product) {
    setEditing(product);
    setForm({
      name: product.name,
      description: product.description,
      price: (product.priceCents / 100).toFixed(2),
      stock: String(product.stock),
      category: product.category,
      imageUrl: product.imageUrl,
      status: product.status === 'draft' ? 'draft' : 'active',
    });
    setImageFile(null);
    setShowForm(true);
  }

  async function saveProduct(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const body = {
      name: form.name,
      description: form.description,
      priceCents: Math.round(Number(form.price) * 100),
      stock: Number(form.stock),
      category: form.category,
      imageUrl: form.imageUrl,
      status: form.status,
    };
    try {
      let productId = editing?.id;
      if (editing) {
        const result = await api<{ product: Product }>(`/catalog/vendor/products/${editing.id}`, {
          method: 'PATCH',
          body,
        });
        productId = result.product.id;
      } else {
        const result = await api<{ product: Product }>('/catalog/vendor/products', { method: 'POST', body });
        productId = result.product.id;
      }
      if (imageFile && productId) {
        await uploadImage<{ product: Product }>(`/catalog/vendor/products/${productId}/image`, imageFile);
      }
      setShowForm(false);
      setImageFile(null);
      flash(editing ? 'Product updated' : 'Product added');
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function archive(product: Product) {
    if (!confirm(`Archive "${product.name}"? It will disappear from the storefront.`)) return;
    try {
      await api(`/catalog/vendor/products/${product.id}`, { method: 'DELETE' });
      flash('Product archived');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveShop(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ vendor: Vendor }>('/vendors/me', { method: 'PATCH', body: shopForm });
      setVendor(result.vendor);
      flash('Shop profile saved');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function setItemStatus(itemId: string, status: 'shipped' | 'delivered') {
    try {
      await api(`/orders/vendor/items/${itemId}`, { method: 'PATCH', body: { status } });
      flash(`Line marked ${status}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (loading) return <Loader label="Opening your seller hub" />;
  if (!vendor) return <ErrorNote message={error || 'Could not load your shop'} onRetry={load} />;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">Seller hub</span>
          <h1>{vendor.name}</h1>
          <p className="muted">
            Public shop page: <Link to={`/shops/${vendor.slug}`}>/shops/{vendor.slug}</Link>
          </p>
        </div>
        <Badge value={vendor.status} />
      </div>

      {vendor.status === 'pending' && (
        <Notice tone="warn">
          Your shop is waiting for admin approval. You can set it up now, but products cannot go live until it is
          approved.
        </Notice>
      )}
      {vendor.status === 'suspended' && (
        <Notice tone="warn">Your shop is suspended. Listings are archived and hidden from shoppers.</Notice>
      )}
      {notice && <Notice tone="success">{notice}</Notice>}
      {error && <ErrorNote message={error} />}

      <div className="tabs">
        {(['overview', 'shop', 'products', 'orders'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'shop' ? 'Shop profile' : t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'orders' && stats.openItems > 0 && <span className="tab-dot">{stats.openItems}</span>}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="stack">
          <div className="stat-grid">
            <div className="stat">
              <span>Revenue</span>
              <strong>{money(stats.revenueCents)}</strong>
              <small>All paid and open orders</small>
            </div>
            <div className="stat">
              <span>Units sold</span>
              <strong>{stats.unitsSold}</strong>
              <small>{stats.orders} orders contain your items</small>
            </div>
            <div className="stat">
              <span>Live listings</span>
              <strong>{summary.active}</strong>
              <small>{summary.totalStock} units in stock</small>
            </div>
            <div className="stat">
              <span>To fulfil</span>
              <strong>{stats.openItems}</strong>
              <small>Order lines waiting to ship</small>
            </div>
          </div>
          <div className="panel">
            <h3>Inventory value</h3>
            <p className="muted">
              {money(summary.inventoryValueCents)} at current prices · {summary.draft} drafts · {summary.active}{' '}
              active · {summary.archived} archived
            </p>
            <div className="row-actions">
              <button className="btn btn-primary" onClick={openCreate} disabled={vendor.status !== 'approved'}>
                Add a product
              </button>
              <button className="btn" onClick={() => setTab('orders')}>
                View orders to fulfil
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'shop' && (
        <form className="panel form-narrow" onSubmit={saveShop}>
          <h3>Shop details</h3>
          <label>
            Shop name
            <input value={shopForm.name} onChange={(e) => setShopForm({ ...shopForm, name: e.target.value })} required />
          </label>
          <label>
            Description
            <textarea
              rows={4}
              value={shopForm.description}
              onChange={(e) => setShopForm({ ...shopForm, description: e.target.value })}
              placeholder="What do you make or sell?"
            />
          </label>
          <label>
            Logo image URL
            <input
              value={shopForm.logoUrl}
              onChange={(e) => setShopForm({ ...shopForm, logoUrl: e.target.value })}
              placeholder="https://…"
            />
          </label>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save shop'}
          </button>
        </form>
      )}

      {tab === 'products' && (
        <div className="stack">
          <div className="row-between">
            <p className="muted">
              {products.length} products · {summary.active} live
            </p>
            <button className="btn btn-primary" onClick={openCreate} disabled={vendor.status !== 'approved'}>
              + Add product
            </button>
          </div>

          {showForm && (
            <form className="panel" onSubmit={saveProduct}>
              <div className="row-between">
                <h3>{editing ? 'Edit product' : 'New product'}</h3>
                <button type="button" className="link-btn" onClick={() => setShowForm(false)}>
                  Close
                </button>
              </div>
              <div className="two-col">
                <label>
                  Name
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </label>
                <label>
                  Category
                  <input
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    required
                  />
                </label>
                <label>
                  Price (₹)
                  <input
                    type="number"
                    step="0.01"
                    min="0.50"
                    value={form.price}
                    onChange={(e) => setForm({ ...form, price: e.target.value })}
                    required
                  />
                </label>
                <label>
                  Stock
                  <input
                    type="number"
                    min="0"
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: e.target.value })}
                    required
                  />
                </label>
                <label>
                  Status
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'draft' })}
                  >
                    <option value="active">Active</option>
                    <option value="draft">Draft</option>
                  </select>
                </label>
                <label>
                  Image URL
                  <input
                    value={form.imageUrl}
                    onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
                    placeholder="https://… (optional)"
                  />
                </label>
                <label>
                  Or upload a photo
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
                  />
                  <span className="muted small">
                    {imageFile ? `${imageFile.name} (will upload on save)` : 'JPEG, PNG or WebP up to 5 MB.'}
                  </span>
                </label>
              </div>
              <label>
                Description
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </label>
              <button className="btn btn-primary" disabled={busy}>
                {busy ? 'Saving…' : editing ? 'Save changes' : 'Create product'}
              </button>
            </form>
          )}

          <div className="panel table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Price</th>
                  <th>Stock</th>
                  <th>Status</th>
                  <th />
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
                    <td>
                      <Money cents={product.priceCents} />
                    </td>
                    <td>{product.stock}</td>
                    <td>
                      <Badge value={product.status} />
                    </td>
                    <td>
                      <div className="row-actions">
                        <button className="link-btn" onClick={() => openEdit(product)}>
                          Edit
                        </button>
                        {product.status !== 'archived' && (
                          <button className="link-btn danger" onClick={() => archive(product)}>
                            Archive
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted center">
                      No products yet. Add your first listing above.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'orders' && (
        <div className="stack">
          {vendorOrders.length === 0 ? (
            <div className="panel muted">No orders yet. When a shopper buys your products, their lines appear here.</div>
          ) : (
            vendorOrders.map((order) => (
              <article className="panel order-card" key={order.orderId}>
                <div className="order-head">
                  <div>
                    <strong>Order #{order.orderId.slice(0, 8)}</strong>
                    <span className="muted small"> · {date(order.createdAt)}</span>
                  </div>
                  <div className="row-actions">
                    <Badge value={order.status} />
                    <strong>
                      <Money cents={order.subtotalCents} />
                    </strong>
                  </div>
                </div>
                <div className="order-items">
                  {order.items.map((item) => (
                    <div className="order-line" key={item.id}>
                      <div>
                        <span>{item.productName}</span>
                        <span className="muted small">
                          {item.quantity} × <Money cents={item.unitPriceCents} />
                        </span>
                      </div>
                      <Badge value={item.fulfillmentStatus} />
                      <div className="row-actions">
                        {item.fulfillmentStatus === 'pending' && (
                          <button className="btn btn-small" onClick={() => setItemStatus(item.id, 'shipped')}>
                            Mark shipped
                          </button>
                        )}
                        {item.fulfillmentStatus === 'shipped' && (
                          <button className="btn btn-small btn-primary" onClick={() => setItemStatus(item.id, 'delivered')}>
                            Mark delivered
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="muted small">You only see and fulfil your own lines from this order.</p>
              </article>
            ))
          )}
        </div>
      )}
    </div>
  );
}
