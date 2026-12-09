import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ProductCard } from '../components/ProductCard';
import { EmptyState, ErrorNote, Loader } from '../components/UI';
import type { Category, Pagination, Product } from '../types';

function Home() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const sort = params.get('sort') ?? 'newest';
  const page = Number(params.get('page') ?? '1');

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ categories: Category[] }>('/catalog/categories')
      .then((r) => setCategories(r.categories))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query = new URLSearchParams({ page: String(page), limit: '12', sort });
    if (q) query.set('q', q);
    if (category) query.set('category', category);
    api<{ products: Product[]; pagination: Pagination }>(`/catalog/products?${query}`, { signal: controller.signal })
      .then((r) => {
        setProducts(r.products);
        setPagination(r.pagination);
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [q, category, sort, page]);

  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  }

  return (
    <div className="stack">
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">Independent shops, one cart</span>
          <h1>
            Find something made
            <br />
            by someone real.
          </h1>
          <p>
            Bazaario brings small shops together. Browse their catalog, check out once, and every seller ships
            their own part of the order.
          </p>
          <div className="hero-actions">
            <a href="#catalog" className="btn btn-primary">
              Start browsing
            </a>
            <Link to="/sell" className="btn btn-ghost">
              Open a shop →
            </Link>
          </div>
          <div className="hero-meta">
            <span>
              <strong>{categories.length}</strong> departments
            </span>
            <span>
              <strong>{pagination?.total ?? '—'}</strong> products
            </span>
            <span>
              <strong>1</strong> checkout
            </span>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-tile tile-a">Ceramics</div>
          <div className="hero-tile tile-b">Coffee</div>
          <div className="hero-tile tile-c">Prints</div>
          <div className="hero-sticker">ships direct from the maker</div>
        </div>
      </section>

      <section id="catalog" className="catalog-head">
        <div>
          <h2>{q ? `Results for “${q}”` : 'Fresh from the shops'}</h2>
          {pagination && (
            <p className="muted">
              {pagination.total} {pagination.total === 1 ? 'product' : 'products'}
              {category && ` in ${category}`}
            </p>
          )}
        </div>
        <select value={sort} onChange={(e) => update('sort', e.target.value)} aria-label="Sort products">
          <option value="newest">Newest first</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
          <option value="name">Name A–Z</option>
        </select>
      </section>

      <div className="chips">
        <button className={`chip ${!category ? 'active' : ''}`} onClick={() => update('category', '')}>
          All
        </button>
        {categories.map((c) => (
          <button
            key={c.name}
            className={`chip ${category === c.name ? 'active' : ''}`}
            onClick={() => update('category', c.name)}
          >
            {c.name} <small>{c.count}</small>
          </button>
        ))}
      </div>

      {error && <ErrorNote message={error} onRetry={() => update('page', String(page))} />}
      {loading ? (
        <Loader label="Loading products" />
      ) : products.length === 0 ? (
        <EmptyState title="Nothing here yet">
          Try another search, or <Link to="/shops">browse the shops</Link>.
        </EmptyState>
      ) : (
        <div className="product-grid">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      )}

      {pagination && pagination.pages > 1 && (
        <div className="pager">
          <button
            className="btn btn-small"
            disabled={page <= 1}
            onClick={() => update('page', String(page - 1))}
          >
            ← Previous
          </button>
          <span className="muted">
            Page {page} of {pagination.pages}
          </span>
          <button
            className="btn btn-small"
            disabled={page >= pagination.pages}
            onClick={() => update('page', String(page + 1))}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

export default Home;
