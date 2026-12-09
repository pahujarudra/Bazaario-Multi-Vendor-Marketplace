import express, { type Express, type Request, type Response, type Router } from 'express';
import cors from 'cors';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import {
  ApiError,
  asyncHandler,
  callService,
  createPool,
  env,
  errorHandler,
  migrate,
  notFound,
  ORDER_STATUSES,
  requireAuth,
  waitForDatabase,
  type OrderStatus,
} from '@market/shared';

const DDL = `
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  customer_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','paid','shipped','delivered','cancelled')),
  subtotal_cents integer NOT NULL,
  shipping_cents integer NOT NULL DEFAULT 0,
  total_cents integer NOT NULL,
  currency text NOT NULL DEFAULT 'INR',
  payment_method text NOT NULL DEFAULT 'cod',
  payment_ref text NOT NULL DEFAULT '',
  paid_at timestamptz,
  shipping_name text NOT NULL,
  shipping_address text NOT NULL,
  shipping_city text NOT NULL DEFAULT '',
  shipping_zip text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  vendor_name text NOT NULL DEFAULT '',
  product_id uuid NOT NULL,
  product_name text NOT NULL,
  image_url text NOT NULL DEFAULT '',
  unit_price_cents integer NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  fulfillment_status text NOT NULL DEFAULT 'pending'
    CHECK (fulfillment_status IN ('pending','shipped','delivered','cancelled'))
);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id);
CREATE INDEX IF NOT EXISTS order_items_vendor_idx ON order_items (vendor_id);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_ref text NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE orders ALTER COLUMN currency SET DEFAULT 'INR';
`;

interface OrderRow {
  id: string;
  customer_id: string;
  customer_name: string;
  status: OrderStatus;
  subtotal_cents: number;
  shipping_cents: number;
  total_cents: number;
  currency: string;
  payment_method: string;
  payment_ref: string;
  paid_at: string | null;
  shipping_name: string;
  shipping_address: string;
  shipping_city: string;
  shipping_zip: string;
  created_at: string;
}

interface ItemRow {
  id: string;
  order_id: string;
  vendor_id: string;
  vendor_name: string;
  product_id: string;
  product_name: string;
  image_url: string;
  unit_price_cents: number;
  quantity: number;
  fulfillment_status: string;
}

interface VendorInfo {
  id: string;
  name: string;
  slug: string;
  status: string;
}

function publicOrder(order: OrderRow, items: ItemRow[]) {
  return {
    id: order.id,
    customerId: order.customer_id,
    customerName: order.customer_name,
    status: order.status,
    subtotalCents: order.subtotal_cents,
    shippingCents: order.shipping_cents,
    totalCents: order.total_cents,
    currency: order.currency,
    paymentMethod: order.payment_method,
    paidAt: order.paid_at,
    shipping: {
      name: order.shipping_name,
      address: order.shipping_address,
      city: order.shipping_city,
      zip: order.shipping_zip,
    },
    createdAt: order.created_at,
    items: items.map((item) => ({
      id: item.id,
      orderId: item.order_id,
      vendorId: item.vendor_id,
      vendorName: item.vendor_name,
      productId: item.product_id,
      productName: item.product_name,
      imageUrl: item.image_url,
      unitPriceCents: item.unit_price_cents,
      quantity: item.quantity,
      fulfillmentStatus: item.fulfillment_status,
    })),
  };
}

async function loadItems(pool: Pool, orderIds: string[]): Promise<ItemRow[]> {
  if (orderIds.length === 0) return [];
  const result = await pool.query<ItemRow>('SELECT * FROM order_items WHERE order_id = ANY($1::uuid[]) ORDER BY id', [
    orderIds,
  ]);
  return result.rows;
}

async function loadOrder(pool: Pool, id: string): Promise<{ order: OrderRow; items: ItemRow[] } | null> {
  const result = await pool.query<OrderRow>('SELECT * FROM orders WHERE id = $1', [id]);
  if (!result.rows[0]) return null;
  return { order: result.rows[0], items: await loadItems(pool, [id]) };
}

async function vendorForUser(vendorsUrl: string, userId: string): Promise<VendorInfo> {
  const result = await callService<{ vendor: VendorInfo }>(vendorsUrl, `/internal/by-user/${userId}`);
  return result.vendor;
}

async function releaseStock(catalogUrl: string, items: ItemRow[]): Promise<void> {
  try {
    await callService(catalogUrl, '/internal/release', {
      method: 'POST',
      body: { items: items.map((i) => ({ productId: i.product_id, quantity: i.quantity })) },
    });
  } catch (err) {
    // Never lose a cancellation because the catalog is briefly down.
    console.error('[orders] stock release failed:', (err as Error).message);
  }
}

/** Real online payments through Razorpay payment links. Without keys, online is not offered. */
function razorpayKeys(): { keyId: string; keySecret: string } | null {
  const keyId = process.env.RAZORPAY_KEY_ID ?? '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET ?? '';
  return keyId && keySecret ? { keyId, keySecret } : null;
}

/** Razorpay settles in the currency of your account. INR for Indian accounts. */
function shopCurrency(): string {
  return (process.env.CURRENCY ?? 'INR').toUpperCase();
}

async function razorpayRequest<T>(path: string, body: unknown): Promise<T> {
  const keys = razorpayKeys();
  if (!keys) throw new ApiError(503, 'Online payments are not set up on this site');
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as
    | { id?: string; short_url?: string; error?: { description?: string; reason?: string } }
    | null;
  if (!response.ok || !data) {
    const message = data?.error?.description ?? data?.error?.reason ?? 'Razorpay did not accept the request';
    console.error('[orders] razorpay error', response.status, message);
    throw new ApiError(502, message);
  }
  return data as T;
}

async function createPaymentLink(order: OrderRow, items: ItemRow[]): Promise<{ id: string; url: string }> {
  const appUrl = env('APP_URL', 'http://localhost:3000').replace(/\/$/, '');
  const link = await razorpayRequest<{ id: string; short_url: string }>('/payment_links', {
    // Prices are stored in the smallest unit of the currency, which is what
    // Razorpay wants too (paise for INR).
    amount: order.total_cents,
    currency: shopCurrency(),
    reference_id: order.id,
    description: `Order ${order.id.slice(0, 8)} — ${items.length} item(s)`,
    callback_url: `${appUrl}/orders?placed=${order.id}`,
    callback_method: 'get',
    notes: { orderId: order.id },
    reminder_enable: false,
  });
  return { id: link.id, url: link.short_url };
}

function verifyRazorpaySignature(payload: string, signature: string, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

interface RazorpayEvent {
  event?: string;
  payload?: {
    payment_link?: {
      entity?: { id?: string; reference_id?: string; notes?: { orderId?: string }; status?: string };
    };
    payment?: { entity?: { id?: string } };
  };
}

/** Razorpay calls this after a real payment. The order turns paid here. */
export function razorpayWebhookHandler(pool: Pool) {
  return async (req: Request, res: Response): Promise<void> => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET ?? '';
    const payload = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const signature = String(req.headers['x-razorpay-signature'] ?? '');
    if (!secret) {
      res.status(400).json({ error: 'Set RAZORPAY_WEBHOOK_SECRET to accept online payments' });
      return;
    }
    if (!payload || !verifyRazorpaySignature(payload, signature, secret)) {
      res.status(400).json({ error: 'Invalid Razorpay signature' });
      return;
    }
    try {
      const event = JSON.parse(payload) as RazorpayEvent;
      if (event.event === 'payment_link.paid') {
        const link = event.payload?.payment_link?.entity ?? {};
        const orderId = link.notes?.orderId ?? link.reference_id;
        const paymentRef = event.payload?.payment?.entity?.id ?? link.id ?? '';
        if (orderId) {
          const result = await pool.query(
            `UPDATE orders SET status = 'paid', paid_at = now(), payment_ref = $1, updated_at = now()
             WHERE id = $2 AND status = 'pending'`,
            [paymentRef, orderId],
          );
          if ((result.rowCount ?? 0) === 0) {
            console.warn(`[orders] razorpay paid an order that is not pending: ${orderId}`);
          }
        }
      }
      res.json({ received: true });
    } catch (err) {
      console.error('[orders] razorpay webhook failed', (err as Error).message);
      res.status(500).json({ error: 'Webhook handler failed' });
    }
  };
}

const checkoutSchema = z.object({
  items: z
    .array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(99) }))
    .min(1, 'Your cart is empty')
    .max(50),
  shippingName: z.string().trim().min(2).max(120),
  shippingAddress: z.string().trim().min(5).max(300),
  shippingCity: z.string().trim().min(2).max(120),
  shippingZip: z.string().trim().min(2).max(20),
  paymentMethod: z.enum(['card', 'cod']).default('card'),
});

export function buildOrdersRouter(pool: Pool, catalogUrl: string, vendorsUrl: string): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ service: 'orders', status: 'ok' });
  });

  // The storefront asks which payment options are real on this deployment.
  router.get('/payment-methods', (_req, res) => {
    res.json({ card: Boolean(razorpayKeys()), cod: true, currency: shopCurrency() });
  });

  // --- Customer checkout ---------------------------------------------------
  router.post(
    '/',
    requireAuth('customer', 'admin'),
    asyncHandler(async (req, res) => {
      const body = checkoutSchema.parse(req.body);
      if (body.paymentMethod === 'card' && !razorpayKeys()) {
        throw new ApiError(400, 'Online payments are not set up on this site yet. Choose cash on delivery.');
      }

      // Merge duplicate lines before stock is reserved.
      const merged = new Map<string, number>();
      for (const item of body.items) {
        merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity);
      }
      const items = [...merged.entries()].map(([productId, quantity]) => ({ productId, quantity }));

      const reservation = await callService<{
        items: Array<{
          productId: string;
          vendorId: string;
          name: string;
          priceCents: number;
          quantity: number;
          imageUrl: string;
        }>;
        totalCents: number;
      }>(catalogUrl, '/internal/reserve', { method: 'POST', body: { items } });

      const vendorMap = new Map<string, string>();
      try {
        const ids = [...new Set(reservation.items.map((i) => i.vendorId))];
        const result = await callService<{ vendors: VendorInfo[] }>(
          vendorsUrl,
          `/internal/bulk?ids=${encodeURIComponent(ids.join(','))}`,
        );
        for (const vendor of result.vendors) vendorMap.set(vendor.id, vendor.name);
      } catch {
        // Names are a display detail; the order still gets created.
      }

      const subtotal = reservation.totalCents;
      // Free delivery from ₹999; otherwise a flat ₹49.
      const shipping = subtotal >= 99_900 ? 0 : 4_900;
      // An online order turns paid when Razorpay confirms the payment. A cash
      // order turns paid when the shop or an admin confirms the cash.
      const status: OrderStatus = 'pending';

      const client: PoolClient = await pool.connect();
      let createdOrderId = '';
      try {
        await client.query('BEGIN');
        const inserted = await client.query<OrderRow>(
          `INSERT INTO orders (customer_id, customer_name, status, subtotal_cents, shipping_cents, total_cents,
             payment_method, shipping_name, shipping_address, shipping_city, shipping_zip)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [
            req.user!.id,
            req.user!.name,
            status,
            subtotal,
            shipping,
            subtotal + shipping,
            body.paymentMethod,
            body.shippingName,
            body.shippingAddress,
            body.shippingCity,
            body.shippingZip,
          ],
        );
        const order = inserted.rows[0];
        for (const item of reservation.items) {
          await client.query(
            `INSERT INTO order_items (order_id, vendor_id, vendor_name, product_id, product_name, image_url,
               unit_price_cents, quantity)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
            [
              order.id,
              item.vendorId,
              vendorMap.get(item.vendorId) ?? 'Shop',
              item.productId,
              item.name,
              item.imageUrl,
              item.priceCents,
              item.quantity,
            ],
          );
        }
        await client.query('COMMIT');
        createdOrderId = order.id;
      } catch (err) {
        await client.query('ROLLBACK');
        await callService(catalogUrl, '/internal/release', {
          method: 'POST',
          body: { items: reservation.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) },
        }).catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      const full = await loadOrder(pool, createdOrderId);

      if (body.paymentMethod === 'card') {
        try {
          const session = await createPaymentLink(full!.order, full!.items);
          await pool.query('UPDATE orders SET payment_ref = $1, updated_at = now() WHERE id = $2', [
            session.id,
            createdOrderId,
          ]);
          res.status(201).json({
            order: publicOrder(full!.order, full!.items),
            checkoutUrl: session.url,
          });
          return;
        } catch (err) {
          // No payment, no order: cancel it and give the stock back.
          await pool.query(`UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = $1`, [
            createdOrderId,
          ]);
          await pool.query(`UPDATE order_items SET fulfillment_status = 'cancelled' WHERE order_id = $1`, [
            createdOrderId,
          ]);
          await callService(catalogUrl, '/internal/release', {
            method: 'POST',
            body: { items: reservation.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) },
          }).catch(() => undefined);
          throw err;
        }
      }

      res.status(201).json({ order: publicOrder(full!.order, full!.items) });
    }),
  );

  // --- Customer orders -----------------------------------------------------
  router.get(
    '/my',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const orders = await pool.query<OrderRow>(
        'SELECT * FROM orders WHERE customer_id = $1 ORDER BY created_at DESC LIMIT 100',
        [req.user!.id],
      );
      const items = await loadItems(
        pool,
        orders.rows.map((o) => o.id),
      );
      res.json({
        orders: orders.rows.map((o) =>
          publicOrder(
            o,
            items.filter((i) => i.order_id === o.id),
          ),
        ),
      });
    }),
  );

  // Re-open the online payment for a pending card order.
  router.post(
    '/:id/pay',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const full = await loadOrder(pool, req.params.id);
      if (!full) throw new ApiError(404, 'Order not found');
      if (full.order.customer_id !== req.user!.id) throw new ApiError(403, 'This is not your order');
      if (full.order.status !== 'pending') throw new ApiError(400, 'This order is already paid or closed');
      if (full.order.payment_method !== 'card') {
        throw new ApiError(400, 'This order is paid on delivery. The shop confirms the cash payment.');
      }
      if (!razorpayKeys()) throw new ApiError(503, 'Online payments are not set up on this site');
      const session = await createPaymentLink(full.order, full.items);
      await pool.query('UPDATE orders SET payment_ref = $1, updated_at = now() WHERE id = $2', [
        session.id,
        full.order.id,
      ]);
      res.json({ checkoutUrl: session.url });
    }),
  );

  router.post(
    '/:id/cancel',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const existing = await loadOrder(pool, req.params.id);
      if (!existing) throw new ApiError(404, 'Order not found');
      const isOwner = existing.order.customer_id === req.user!.id;
      const isAdmin = req.user!.role === 'admin';
      if (!isOwner && !isAdmin) throw new ApiError(403, 'You cannot cancel this order');
      if (!['pending', 'paid'].includes(existing.order.status)) {
        throw new ApiError(400, 'This order can no longer be cancelled');
      }
      await pool.query(
        `UPDATE orders SET status = 'cancelled', updated_at = now() WHERE id = $1`,
        [existing.order.id],
      );
      await pool.query(`UPDATE order_items SET fulfillment_status = 'cancelled' WHERE order_id = $1`, [
        existing.order.id,
      ]);
      await releaseStock(catalogUrl, existing.items);
      const full = await loadOrder(pool, existing.order.id);
      res.json({ order: publicOrder(full!.order, full!.items) });
    }),
  );

  // --- Vendor fulfilment ---------------------------------------------------
  router.get(
    '/vendor',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const result = await pool.query<ItemRow & { order_status: OrderStatus; created_at: string }>(
        `SELECT oi.*, o.status AS order_status, o.created_at
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.vendor_id = $1 ORDER BY o.created_at DESC LIMIT 300`,
        [vendor.id],
      );
      const grouped = new Map<string, { orderId: string; status: OrderStatus; createdAt: string; items: unknown[]; subtotalCents: number }>();
      for (const row of result.rows) {
        const entry = grouped.get(row.order_id) ?? {
          orderId: row.order_id,
          status: row.order_status,
          createdAt: row.created_at,
          items: [],
          subtotalCents: 0,
        };
        entry.items.push({
          id: row.id,
          productName: row.product_name,
          quantity: row.quantity,
          unitPriceCents: row.unit_price_cents,
          fulfillmentStatus: row.fulfillment_status,
        });
        entry.subtotalCents += row.unit_price_cents * row.quantity;
        grouped.set(row.order_id, entry);
      }
      res.json({ vendor, orders: [...grouped.values()] });
    }),
  );

  router.patch(
    '/vendor/items/:itemId',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const { status } = z.object({ status: z.enum(['pending', 'shipped', 'delivered']) }).parse(req.body);
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const updated = await pool.query<ItemRow>(
        `UPDATE order_items SET fulfillment_status = $1
         WHERE id = $2 AND vendor_id = $3 RETURNING *`,
        [status, req.params.itemId, vendor.id],
      );
      if (!updated.rows[0]) throw new ApiError(404, 'Order line not found');
      const item = updated.rows[0];

      const siblings = await pool.query<ItemRow>('SELECT * FROM order_items WHERE order_id = $1', [item.order_id]);
      const live = siblings.rows.filter((i) => i.fulfillment_status !== 'cancelled');
      const orderStatus: OrderStatus | null = live.every((i) => i.fulfillment_status === 'delivered')
        ? 'delivered'
        : live.some((i) => i.fulfillment_status === 'shipped' || i.fulfillment_status === 'delivered')
          ? 'shipped'
          : null;
      if (orderStatus) {
        await pool.query('UPDATE orders SET status = $1, updated_at = now() WHERE id = $2 AND status <> $3', [
          orderStatus,
          item.order_id,
          'cancelled',
        ]);
      }
      res.json({
        item: {
          id: item.id,
          orderId: item.order_id,
          vendorId: item.vendor_id,
          productName: item.product_name,
          unitPriceCents: item.unit_price_cents,
          quantity: item.quantity,
          fulfillmentStatus: item.fulfillment_status,
        },
        orderStatus: orderStatus ?? 'pending',
      });
    }),
  );

  // --- Order detail (owner or admin) ---------------------------------------
  router.get(
    '/:id',
    requireAuth(),
    asyncHandler(async (req, res) => {
      const full = await loadOrder(pool, req.params.id);
      if (!full) throw new ApiError(404, 'Order not found');
      const isOwner = full.order.customer_id === req.user!.id;
      if (!isOwner && req.user!.role !== 'admin') throw new ApiError(403, 'You cannot view this order');
      res.json({ order: publicOrder(full.order, full.items) });
    }),
  );

  // --- Admin ---------------------------------------------------------------
  router.get(
    '/admin/orders',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const status = String(req.query.status ?? '').trim();
      const q = String(req.query.q ?? '').trim();
      const orders = await pool.query<OrderRow>(
        `SELECT * FROM orders
         WHERE ($1 = '' OR status = $1)
           AND ($2 = '' OR id::text ILIKE $2 || '%' OR customer_name ILIKE '%' || $2 || '%' OR shipping_name ILIKE '%' || $2 || '%')
         ORDER BY created_at DESC LIMIT 150`,
        [status, q],
      );
      const items = await loadItems(
        pool,
        orders.rows.map((o) => o.id),
      );
      res.json({
        orders: orders.rows.map((o) =>
          publicOrder(
            o,
            items.filter((i) => i.order_id === o.id),
          ),
        ),
      });
    }),
  );

  router.patch(
    '/admin/orders/:id/status',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const { status } = z.object({ status: z.enum(ORDER_STATUSES) }).parse(req.body);
      const existing = await loadOrder(pool, req.params.id);
      if (!existing) throw new ApiError(404, 'Order not found');
      if (status === 'cancelled' && existing.order.status !== 'cancelled') {
        await releaseStock(catalogUrl, existing.items);
        await pool.query(`UPDATE order_items SET fulfillment_status = 'cancelled' WHERE order_id = $1`, [
          existing.order.id,
        ]);
      }
      await pool.query('UPDATE orders SET status = $1, updated_at = now() WHERE id = $2', [
        status,
        existing.order.id,
      ]);
      const full = await loadOrder(pool, existing.order.id);
      res.json({ order: publicOrder(full!.order, full!.items) });
    }),
  );

  router.get(
    '/admin/stats',
    requireAuth('admin'),
    asyncHandler(async (_req, res) => {
      const [totals, topVendors] = await Promise.all([
        pool.query<{ orders: string; revenue: string; customers: string; pending: string }>(
          `SELECT count(*)::text AS orders,
                  coalesce(sum(total_cents) FILTER (WHERE status <> 'cancelled'),0)::text AS revenue,
                  count(DISTINCT customer_id)::text AS customers,
                  count(*) FILTER (WHERE status IN ('pending','paid'))::text AS pending
           FROM orders`,
        ),
        pool.query<{ vendor_id: string; revenue: string; units: string }>(
          `SELECT oi.vendor_id,
                  sum(oi.unit_price_cents * oi.quantity)::text AS revenue,
                  sum(oi.quantity)::text AS units
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.status <> 'cancelled'
           GROUP BY oi.vendor_id ORDER BY sum(oi.unit_price_cents * oi.quantity) DESC LIMIT 5`,
        ),
      ]);

      let names = new Map<string, string>();
      if (topVendors.rows.length > 0) {
        try {
          const result = await callService<{ vendors: VendorInfo[] }>(
            vendorsUrl,
            `/internal/bulk?ids=${encodeURIComponent(topVendors.rows.map((v) => v.vendor_id).join(','))}`,
          );
          names = new Map(result.vendors.map((v) => [v.id, v.name]));
        } catch {
          // Keep stats available if the vendors service is down.
        }
      }

      res.json({
        stats: {
          orders: Number(totals.rows[0]?.orders ?? 0),
          revenueCents: Number(totals.rows[0]?.revenue ?? 0),
          customers: Number(totals.rows[0]?.customers ?? 0),
          openOrders: Number(totals.rows[0]?.pending ?? 0),
          topVendors: topVendors.rows.map((v) => ({
            vendorId: v.vendor_id,
            vendorName: names.get(v.vendor_id) ?? 'Shop',
            revenueCents: Number(v.revenue),
            units: Number(v.units),
          })),
        },
      });
    }),
  );

  router.get(
    '/vendor/stats',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const result = await pool.query<{ units: string; revenue: string; orders: string; open: string }>(
        `SELECT coalesce(sum(oi.quantity),0)::text AS units,
                coalesce(sum(oi.unit_price_cents * oi.quantity) FILTER (WHERE o.status <> 'cancelled'),0)::text AS revenue,
                count(DISTINCT oi.order_id)::text AS orders,
                count(*) FILTER (WHERE oi.fulfillment_status = 'pending' AND o.status <> 'cancelled')::text AS open
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.vendor_id = $1`,
        [vendor.id],
      );
      const row = result.rows[0];
      res.json({
        stats: {
          unitsSold: Number(row?.units ?? 0),
          revenueCents: Number(row?.revenue ?? 0),
          orders: Number(row?.orders ?? 0),
          openItems: Number(row?.open ?? 0),
        },
      });
    }),
  );

  return router;
}

export const ORDERS_DDL = DDL;

let app: Express | null = null;

export async function initOrders(): Promise<Express> {
  if (app) return app;
  const pool = createPool('orders');
  await waitForDatabase(pool);
  await migrate(pool, 'orders', ORDERS_DDL);

  const service = express();
  service.use(cors({ origin: env('CORS_ORIGIN', '*') }));
  // Razorpay needs the raw bytes to check its signature, so this route comes
  // before the JSON parser.
  service.post(
    '/razorpay/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    razorpayWebhookHandler(pool),
  );
  service.use(express.json({ limit: '1mb' }));
  service.use(
    buildOrdersRouter(
      pool,
      env('CATALOG_URL', `http://localhost:${env('CATALOG_PORT', '4003')}`),
      env('VENDORS_URL', `http://localhost:${env('VENDORS_PORT', '4002')}`),
    ),
  );
  service.use(notFound);
  service.use(errorHandler);
  app = service;
  return service;
}
