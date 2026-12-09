export type Role = 'customer' | 'vendor' | 'admin';
export type VendorStatus = 'pending' | 'approved' | 'suspended';
export type OrderStatus = 'pending' | 'paid' | 'shipped' | 'delivered' | 'cancelled';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  createdAt?: string;
}

export interface Vendor {
  id: string;
  userId?: string;
  name: string;
  slug: string;
  description: string;
  logoUrl: string;
  status: VendorStatus;
  createdAt?: string;
}

export interface Product {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorSlug: string;
  name: string;
  description: string;
  priceCents: number;
  stock: number;
  category: string;
  imageUrl: string;
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
}

export interface Category {
  name: string;
  count: number;
}

export interface CartLine {
  product: Product;
  quantity: number;
}

export interface OrderItem {
  id: string;
  orderId?: string;
  vendorId: string;
  vendorName: string;
  productId: string;
  productName: string;
  imageUrl: string;
  unitPriceCents: number;
  quantity: number;
  fulfillmentStatus: 'pending' | 'shipped' | 'delivered' | 'cancelled';
}

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  status: OrderStatus;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  paymentMethod: string;
  paidAt?: string | null;
  shipping: { name: string; address: string; city: string; zip: string };
  createdAt: string;
  items: OrderItem[];
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface VendorOrder {
  orderId: string;
  status: OrderStatus;
  createdAt: string;
  subtotalCents: number;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    unitPriceCents: number;
    fulfillmentStatus: string;
  }>;
}

export interface AdminStats {
  orders: number;
  revenueCents: number;
  customers: number;
  openOrders: number;
  topVendors: Array<{ vendorId: string; vendorName: string; revenueCents: number; units: number }>;
}
