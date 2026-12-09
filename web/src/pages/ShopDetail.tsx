import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { ProductCard } from '../components/ProductCard';
import { EmptyState, ErrorNote, Loader, ProductImage } from '../components/UI';
import type { Product, Vendor } from '../types';

export default function ShopDetail() {
  const { slug = '' } = useParams();
  const [vendor, setVendor] = useState<Vendor | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api<{ vendor: Vendor }>(`/vendors/${encodeURIComponent(slug)}`, { signal: controller.signal })
      .then(async (r) => {
        setVendor(r.vendor);
        const list = await api<{ products: Product[] }>(
          `/catalog/products?${new URLSearchParams({ vendorId: r.vendor.id, limit: '60' })}`,
          { signal: controller.signal },
        );
        setProducts(list.products);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [slug]);

  if (loading) return <Loader label="Opening shop" />;
  if (error) return <ErrorNote message={error} />;
  if (!vendor) return null;

  return (
    <div className="stack">
      <div className="shop-banner">
        <ProductImage src={vendor.logoUrl} alt={vendor.name} className="shop-logo" />
        <div>
          <span className="eyebrow">Independent shop</span>
          <h1>{vendor.name}</h1>
          <p className="muted">{vendor.description || 'This shop has not written a description yet.'}</p>
          <span className="badge green">approved seller</span>
        </div>
      </div>

      <div className="catalog-head">
        <h2>Shelf</h2>
        <Link to="/shops" className="inline-link">
          ← All shops
        </Link>
      </div>

      {products.length === 0 ? (
        <EmptyState title="This shop has no products yet">Check back soon.</EmptyState>
      ) : (
        <div className="product-grid">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}
    </div>
  );
}
