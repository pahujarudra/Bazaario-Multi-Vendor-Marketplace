import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { Layout } from './components/Layout';
import { Loader } from './components/UI';
import Home from './pages/Home';
import Shops from './pages/Shops';
import ShopDetail from './pages/ShopDetail';
import ProductDetail from './pages/ProductDetail';
import CartPage from './pages/Cart';
import Checkout from './pages/Checkout';
import Orders from './pages/Orders';
import Login from './pages/Login';
import Register from './pages/Register';
import Sell from './pages/Sell';
import VendorDashboard from './pages/VendorDashboard';
import AdminDashboard from './pages/AdminDashboard';
import NotFound from './pages/NotFound';
import type { Role } from './types';

function Guard({ roles, children }: { roles?: Role[]; children: JSX.Element }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loader label="Checking your session" />;
  if (!user) {
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="shops" element={<Shops />} />
        <Route path="shops/:slug" element={<ShopDetail />} />
        <Route path="product/:id" element={<ProductDetail />} />
        <Route path="cart" element={<CartPage />} />
        <Route
          path="checkout"
          element={
            <Guard>
              <Checkout />
            </Guard>
          }
        />
        <Route
          path="orders"
          element={
            <Guard>
              <Orders />
            </Guard>
          }
        />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="sell" element={<Sell />} />
        <Route
          path="dashboard"
          element={
            <Guard roles={['vendor']}>
              <VendorDashboard />
            </Guard>
          }
        />
        <Route
          path="admin"
          element={
            <Guard roles={['admin']}>
              <AdminDashboard />
            </Guard>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
