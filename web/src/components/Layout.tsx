import { useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import { useCart } from '../CartContext';

export function Layout() {
  const { user, logout } = useAuth();
  const { count } = useCart();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');

  function onSearch(event: FormEvent) {
    event.preventDefault();
    const q = search.trim();
    navigate(q ? `/?q=${encodeURIComponent(q)}` : '/');
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">
            <span className="brand-mark">B</span>
            <span>
              Bazaario<small>multi-vendor market</small>
            </span>
          </Link>

          <form className="search" onSubmit={onSearch} role="search">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products, shops…"
              aria-label="Search products"
            />
            <button type="submit" aria-label="Search">
              ⌕
            </button>
          </form>

          <nav className="nav">
            <NavLink to="/" end>
              Shop
            </NavLink>
            <NavLink to="/shops">Shops</NavLink>
            {user?.role === 'vendor' && <NavLink to="/dashboard">Seller hub</NavLink>}
            {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
            {!user && <NavLink to="/sell">Sell</NavLink>}
            <Link to="/cart" className="cart-link">
              Cart{count > 0 && <span className="cart-count">{count}</span>}
            </Link>
            {user ? (
              <div className="user-menu">
                <span className="avatar">{user.name.charAt(0).toUpperCase()}</span>
                <div className="user-pop">
                  <strong>{user.name}</strong>
                  <span className="muted small">{user.email}</span>
                  {user.role === 'vendor' && <Link to="/dashboard">Seller hub</Link>}
                  {user.role === 'admin' && <Link to="/admin">Admin console</Link>}
                  <Link to="/orders">My orders</Link>
                  <button
                    type="button"
                    onClick={() => {
                      logout();
                      navigate('/');
                    }}
                  >
                    Sign out
                  </button>
                </div>
              </div>
            ) : (
              <NavLink to="/login" className="btn btn-small btn-ghost">
                Sign in
              </NavLink>
            )}
          </nav>
        </div>
      </header>

      <main className="page">
        <Outlet />
      </main>

      <footer className="footer">
        <div>
          <strong>Bazaario</strong> — one marketplace, many independent shops.
        </div>
        <div className="footer-links">
          <Link to="/shops">Browse shops</Link>
          <Link to="/sell">Open a shop</Link>
          <a href="/api/health">Service status</a>
        </div>
      </footer>
    </div>
  );
}
