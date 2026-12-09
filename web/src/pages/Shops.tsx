import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { EmptyState, ErrorNote, Loader, ProductImage } from '../components/UI';
import type { Vendor } from '../types';

export default function Shops() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api<{ vendors: Vendor[] }>(`/vendors?${new URLSearchParams({ q })}`, { signal: controller.signal })
      .then((r) => setVendors(r.vendors))
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [q]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <span className="eyebrow">The people behind the products</span>
          <h1>Shops on Bazaario</h1>
          <p className="muted">Every shop is run by an independent seller. Browse their shelves directly.</p>
        </div>
        <input
          type="search"
          className="inline-search"
          value={q}
          placeholder="Find a shop…"
          onChange={(e) => {
            const next = new URLSearchParams(params);
            if (e.target.value) next.set('q', e.target.value);
            else next.delete('q');
            setParams(next);
          }}
        />
      </div>

      {error && <ErrorNote message={error} />}
      {loading ? (
        <Loader label="Loading shops" />
      ) : vendors.length === 0 ? (
        <EmptyState title="No shops found">
          <Link to="/sell">Open the first one</Link>.
        </EmptyState>
      ) : (
        <div className="vendor-grid">
          {vendors.map((vendor) => (
            <Link to={`/shops/${vendor.slug}`} key={vendor.id} className="vendor-card">
              <ProductImage src={vendor.logoUrl} alt={vendor.name} className="vendor-logo" />
              <div>
                <h3>{vendor.name}</h3>
                <p className="muted">{vendor.description || 'An independent shop on Bazaario.'}</p>
                <span className="inline-link">Visit shop →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
