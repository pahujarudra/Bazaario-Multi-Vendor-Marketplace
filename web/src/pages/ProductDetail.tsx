import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, money } from '../api';
import { useCart } from '../CartContext';
import { ErrorNote, Loader, Money, ProductImage } from '../components/UI';
import type { Product } from '../types';

export default function ProductDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { add } = useCart();
  const [product, setProduct] = useState<Product | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api<{ product: Product }>(`/catalog/products/${encodeURIComponent(id)}`, { signal: controller.signal })
      .then((r) => setProduct(r.product))
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id]);

  if (loading) return <Loader label="Loading product" />;
  if (error) return <ErrorNote message={error} />;
  if (!product) return null;

  return (
    <div className="stack">
      <nav className="crumbs">
        <Link to="/">Shop</Link> / <Link to={`/shops/${product.vendorSlug}`}>{product.vendorName}</Link> /{' '}
        <span>{product.name}</span>
      </nav>

      <div className="product-detail">
        <div className="detail-media">
          <ProductImage src={product.imageUrl} alt={product.name} />
        </div>
        <div className="detail-copy">
          <span className="eyebrow">{product.category}</span>
          <h1>{product.name}</h1>
          <p className="detail-vendor">
            Sold by{' '}
            <Link to={`/shops/${product.vendorSlug}`} className="inline-link">
              {product.vendorName}
            </Link>
          </p>
          <div className="detail-price">{money(product.priceCents)}</div>
          <p className="detail-desc">{product.description || 'No description for this product yet.'}</p>

          <div className="buy-box">
            <label>
              Quantity
              <input
                type="number"
                min={1}
                max={Math.max(1, product.stock)}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Math.min(product.stock, Number(e.target.value) || 1)))}
                disabled={product.stock < 1}
              />
            </label>
            <span className={`stock ${product.stock < 1 ? 'out' : ''}`}>
              {product.stock < 1 ? 'Sold out' : `${product.stock} available`}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={product.stock < 1}
              onClick={() => {
                add(product, quantity);
                setAdded(true);
                setTimeout(() => setAdded(false), 1800);
              }}
            >
              {product.stock < 1 ? 'Sold out' : 'Add to cart'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/cart')}>
              Go to cart
            </button>
            {added && <span className="added">Added ✓</span>}
          </div>

          <div className="detail-facts">
            <div>
              <strong>Fast dispatch</strong>
              <span className="muted">The seller ships this item directly.</span>
            </div>
            <div>
              <strong>Buyer protection</strong>
              <span className="muted">Cancel while the order is pending or paid.</span>
            </div>
            <div>
              <strong>Stock is live</strong>
              <span className="muted">Stock comes from the catalog service.</span>
            </div>
          </div>
        </div>
      </div>

      <div className="muted small">
        Listing <Money cents={product.priceCents} /> · <span className="badge gray">{product.status}</span>
      </div>
    </div>
  );
}
