import express, { type Express, type Router } from 'express';
import cors from 'cors';
import { z } from 'zod';
import type { Pool, PoolClient } from 'pg';
import {
  ApiError,
  asyncHandler,
  callService,
  createPool,
  env,
  errorHandler,
  internalOnly,
  migrate,
  notFound,
  pageParams,
  requireAuth,
  waitForDatabase,
} from '@market/shared';

const DDL = `
CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  category text NOT NULL DEFAULT 'General',
  image_url text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS products_vendor_idx ON products (vendor_id);
CREATE INDEX IF NOT EXISTS products_status_idx ON products (status);
CREATE INDEX IF NOT EXISTS products_category_idx ON products (category);
CREATE TABLE IF NOT EXISTS product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  vendor_id uuid NOT NULL,
  mime text NOT NULL,
  bytes bytea NOT NULL,
  size integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_images_product_idx ON product_images (product_id);
`;

// Image uploads are stored in the catalog schema and served from this service,
// so a vendor photo works on any host without a separate file server.
function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

interface ProductRow {
  id: string;
  vendor_id: string;
  name: string;
  description: string;
  price_cents: number;
  stock: number;
  category: string;
  image_url: string;
  status: 'draft' | 'active' | 'archived';
  created_at: string;
  updated_at: string;
}

interface VendorInfo {
  id: string;
  name: string;
  slug: string;
  status?: string;
}

function publicProduct(row: ProductRow, vendor?: VendorInfo | null) {
  return {
    id: row.id,
    vendorId: row.vendor_id,
    vendorName: vendor?.name ?? 'Unknown shop',
    vendorSlug: vendor?.slug ?? '',
    name: row.name,
    description: row.description,
    priceCents: row.price_cents,
    stock: row.stock,
    category: row.category,
    imageUrl: row.image_url,
    status: row.status,
    createdAt: row.created_at,
  };
}

const productSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(4000).optional().default(''),
  priceCents: z.number().int().min(50, 'Minimum price is $0.50').max(100_000_000),
  stock: z.number().int().min(0).max(1_000_000),
  category: z.string().trim().min(2).max(60).optional().default('General'),
  imageUrl: z.string().trim().max(500).optional().default(''),
  status: z.enum(['draft', 'active']).optional().default('active'),
});

async function vendorForUser(vendorsUrl: string, userId: string): Promise<VendorInfo> {
  const result = await callService<{ vendor: VendorInfo }>(vendorsUrl, `/internal/by-user/${userId}`);
  return result.vendor;
}

async function vendorsByIds(vendorsUrl: string, ids: string[]): Promise<Map<string, VendorInfo>> {
  const unique = [...new Set(ids)].slice(0, 100);
  if (unique.length === 0) return new Map();
  try {
    const result = await callService<{ vendors: VendorInfo[] }>(
      vendorsUrl,
      `/internal/bulk?ids=${encodeURIComponent(unique.join(','))}`,
    );
    return new Map(result.vendors.map((v) => [v.id, v]));
  } catch {
    return new Map();
  }
}

export function buildCatalogRouter(pool: Pool, vendorsUrl: string): Router {
  const router = express.Router();
  const sortMap: Record<string, string> = {
    newest: 'created_at DESC',
    price_asc: 'price_cents ASC',
    price_desc: 'price_cents DESC',
    name: 'name ASC',
  };

  router.get('/health', (_req, res) => {
    res.json({ service: 'catalog', status: 'ok' });
  });

  router.get(
    '/categories',
    asyncHandler(async (_req, res) => {
      const result = await pool.query<{ category: string; count: string }>(
        `SELECT category, count(*)::text AS count FROM products
         WHERE status = 'active' GROUP BY category ORDER BY count(*) DESC, category ASC`,
      );
      res.json({ categories: result.rows.map((r) => ({ name: r.category, count: Number(r.count) })) });
    }),
  );

  // --- Public catalog ------------------------------------------------------
  router.get(
    '/products',
    asyncHandler(async (req, res) => {
      const { page, limit, offset } = pageParams(req.query as Record<string, unknown>);
      const q = String(req.query.q ?? '').trim();
      const category = String(req.query.category ?? '').trim();
      const vendorId = String(req.query.vendorId ?? '').trim();
      const minPrice = Number.parseInt(String(req.query.minPrice ?? ''), 10);
      const maxPrice = Number.parseInt(String(req.query.maxPrice ?? ''), 10);
      const sort = sortMap[String(req.query.sort ?? 'newest')] ?? sortMap.newest;

      const where: string[] = [`status = 'active'`];
      const values: unknown[] = [];
      if (q) {
        values.push(q);
        where.push(`(name ILIKE '%' || $${values.length} || '%' OR description ILIKE '%' || $${values.length} || '%')`);
      }
      if (category) {
        values.push(category);
        where.push(`category = $${values.length}`);
      }
      if (vendorId) {
        values.push(vendorId);
        where.push(`vendor_id = $${values.length}`);
      }
      if (Number.isFinite(minPrice)) {
        values.push(minPrice);
        where.push(`price_cents >= $${values.length}`);
      }
      if (Number.isFinite(maxPrice)) {
        values.push(maxPrice);
        where.push(`price_cents <= $${values.length}`);
      }
      const whereSql = where.join(' AND ');

      const [list, total] = await Promise.all([
        pool.query<ProductRow>(
          `SELECT * FROM products WHERE ${whereSql} ORDER BY ${sort} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, limit, offset],
        ),
        pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM products WHERE ${whereSql}`, values),
      ]);
      const vendorMap = await vendorsByIds(
        vendorsUrl,
        list.rows.map((r) => r.vendor_id),
      );
      const count = Number(total.rows[0]?.count ?? 0);
      res.json({
        products: list.rows.map((r) => publicProduct(r, vendorMap.get(r.vendor_id))),
        pagination: { page, limit, total: count, pages: Math.ceil(count / limit) || 1 },
      });
    }),
  );

  router.get(
    '/images/:id',
    asyncHandler(async (req, res) => {
      const result = await pool.query<{ mime: string; bytes: Buffer }>(
        'SELECT mime, bytes FROM product_images WHERE id = $1',
        [req.params.id],
      );
      if (!result.rows[0]) throw new ApiError(404, 'Image not found');
      res.setHeader('Content-Type', result.rows[0].mime);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(result.rows[0].bytes);
    }),
  );

  router.get(
    '/products/:id',
    asyncHandler(async (req, res) => {
      const result = await pool.query<ProductRow>('SELECT * FROM products WHERE id = $1', [req.params.id]);
      if (!result.rows[0] || result.rows[0].status !== 'active') throw new ApiError(404, 'Product not found');
      const vendorMap = await vendorsByIds(vendorsUrl, [result.rows[0].vendor_id]);
      res.json({ product: publicProduct(result.rows[0], vendorMap.get(result.rows[0].vendor_id)) });
    }),
  );

  // --- Vendor product management ------------------------------------------
  router.get(
    '/vendor/products',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const result = await pool.query<ProductRow>('SELECT * FROM products WHERE vendor_id = $1 ORDER BY created_at DESC', [
        vendor.id,
      ]);
      res.json({ products: result.rows.map((r) => publicProduct(r, vendor)) });
    }),
  );

  router.get(
    '/vendor/summary',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const result = await pool.query<{ status: string; count: string; stock: string; value: string }>(
        `SELECT status, count(*)::text AS count,
                coalesce(sum(stock),0)::text AS stock,
                coalesce(sum(stock * price_cents),0)::text AS value
         FROM products WHERE vendor_id = $1 GROUP BY status`,
        [vendor.id],
      );
      const summary = { draft: 0, active: 0, archived: 0, totalStock: 0, inventoryValueCents: 0 };
      for (const row of result.rows) {
        if (row.status === 'draft' || row.status === 'active' || row.status === 'archived') {
          summary[row.status] = Number(row.count);
        }
        summary.totalStock += Number(row.stock);
        summary.inventoryValueCents += Number(row.value);
      }
      res.json({ summary, vendor });
    }),
  );

  router.post(
    '/vendor/products',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      if (vendor.status !== 'approved') {
        throw new ApiError(403, 'Your shop must be approved by an admin before you add products');
      }
      const body = productSchema.parse(req.body);
      const result = await pool.query<ProductRow>(
        `INSERT INTO products (vendor_id, name, description, price_cents, stock, category, image_url, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          vendor.id,
          body.name,
          body.description,
          body.priceCents,
          body.stock,
          body.category || 'General',
          body.imageUrl,
          body.status,
        ],
      );
      res.status(201).json({ product: publicProduct(result.rows[0], vendor) });
    }),
  );

  router.patch(
    '/vendor/products/:id',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const current = await pool.query<ProductRow>('SELECT * FROM products WHERE id = $1 AND vendor_id = $2', [
        req.params.id,
        vendor.id,
      ]);
      if (!current.rows[0]) throw new ApiError(404, 'Product not found');
      const body = productSchema.partial().parse(req.body);
      const row = current.rows[0];
      const result = await pool.query<ProductRow>(
        `UPDATE products SET name=$1, description=$2, price_cents=$3, stock=$4, category=$5,
           image_url=$6, status=$7, updated_at=now() WHERE id=$8 RETURNING *`,
        [
          body.name ?? row.name,
          body.description ?? row.description,
          body.priceCents ?? row.price_cents,
          body.stock ?? row.stock,
          body.category ?? row.category,
          body.imageUrl ?? row.image_url,
          body.status ?? row.status,
          row.id,
        ],
      );
      res.json({ product: publicProduct(result.rows[0], vendor) });
    }),
  );

  /**
   * Upload a real product photo. The vendor sends the image bytes as the
   * request body (max 5 MB) and the product image URL points at this service.
   */
  router.post(
    '/vendor/products/:id/image',
    requireAuth('vendor'),
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const product = await pool.query<ProductRow>('SELECT * FROM products WHERE id = $1 AND vendor_id = $2', [
        req.params.id,
        vendor.id,
      ]);
      if (!product.rows[0]) throw new ApiError(404, 'Product not found');

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length === 0) throw new ApiError(400, 'Send the image file as the request body');
      const mime = detectImageMime(buffer);
      if (!mime) throw new ApiError(415, 'Use a JPEG, PNG or WebP image');

      const image = await pool.query<{ id: string }>(
        `INSERT INTO product_images (product_id, vendor_id, mime, bytes, size)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [product.rows[0].id, vendor.id, mime, buffer, buffer.length],
      );
      const updated = await pool.query<ProductRow>(
        'UPDATE products SET image_url = $1, updated_at = now() WHERE id = $2 RETURNING *',
        [`/api/catalog/images/${image.rows[0].id}`, product.rows[0].id],
      );
      res.status(201).json({ product: publicProduct(updated.rows[0], vendor) });
    }),
  );

  router.delete(
    '/vendor/products/:id',
    requireAuth('vendor'),
    asyncHandler(async (req, res) => {
      const vendor = await vendorForUser(vendorsUrl, req.user!.id);
      const result = await pool.query(
        `UPDATE products SET status = 'archived', updated_at = now()
         WHERE id = $1 AND vendor_id = $2 RETURNING id`,
        [req.params.id, vendor.id],
      );
      if (!result.rows[0]) throw new ApiError(404, 'Product not found');
      res.json({ ok: true });
    }),
  );

  // --- Admin moderation ----------------------------------------------------
  router.get(
    '/admin/products',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const q = String(req.query.q ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const result = await pool.query<ProductRow>(
        `SELECT * FROM products
         WHERE ($1 = '' OR name ILIKE '%' || $1 || '%')
           AND ($2 = '' OR status = $2)
         ORDER BY created_at DESC LIMIT 200`,
        [q, status],
      );
      const vendorMap = await vendorsByIds(vendorsUrl, result.rows.map((r) => r.vendor_id));
      res.json({ products: result.rows.map((r) => publicProduct(r, vendorMap.get(r.vendor_id))) });
    }),
  );

  router.get(
    '/admin/summary',
    requireAuth('admin'),
    asyncHandler(async (_req, res) => {
      const result = await pool.query<{ status: string; count: string }>(
        'SELECT status, count(*)::text AS count FROM products GROUP BY status',
      );
      const counts = { draft: 0, active: 0, archived: 0 };
      for (const row of result.rows) {
        if (row.status in counts) counts[row.status as keyof typeof counts] = Number(row.count);
      }
      res.json({ counts });
    }),
  );

  router.patch(
    '/admin/products/:id/status',
    requireAuth('admin'),
    asyncHandler(async (req, res) => {
      const { status } = z.object({ status: z.enum(['draft', 'active', 'archived']) }).parse(req.body);
      const result = await pool.query<ProductRow>(
        'UPDATE products SET status = $1, updated_at = now() WHERE id = $2 RETURNING *',
        [status, req.params.id],
      );
      if (!result.rows[0]) throw new ApiError(404, 'Product not found');
      const vendorMap = await vendorsByIds(vendorsUrl, [result.rows[0].vendor_id]);
      res.json({ product: publicProduct(result.rows[0], vendorMap.get(result.rows[0].vendor_id)) });
    }),
  );

  // --- Service-to-service --------------------------------------------------
  router.post(
    '/internal/vendor/:vendorId/archive',
    internalOnly,
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        `UPDATE products SET status = 'archived', updated_at = now()
         WHERE vendor_id = $1 AND status <> 'archived' RETURNING id`,
        [req.params.vendorId],
      );
      res.json({ archived: result.rowCount ?? 0 });
    }),
  );

  /**
   * Validate stock and take it in one transaction. Orders calls this at
   * checkout, so prices and availability always come from the catalog owner.
   */
  router.post(
    '/internal/reserve',
    internalOnly,
    asyncHandler(async (req, res) => {
      const { items } = z
        .object({
          items: z
            .array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(99) }))
            .min(1)
            .max(50),
        })
        .parse(req.body);

      const client: PoolClient = await pool.connect();
      try {
        await client.query('BEGIN');
        const reserved: Array<{
          productId: string;
          vendorId: string;
          name: string;
          priceCents: number;
          quantity: number;
          imageUrl: string;
        }> = [];
        let totalCents = 0;

        for (const item of items) {
          const result = await client.query<ProductRow>('SELECT * FROM products WHERE id = $1 FOR UPDATE', [
            item.productId,
          ]);
          const product = result.rows[0];
          if (!product || product.status !== 'active') {
            throw new ApiError(409, 'A product in your cart is no longer available');
          }
          if (product.stock < item.quantity) {
            throw new ApiError(409, `Only ${product.stock} left of ${product.name}`);
          }
          await client.query('UPDATE products SET stock = stock - $1, updated_at = now() WHERE id = $2', [
            item.quantity,
            product.id,
          ]);
          reserved.push({
            productId: product.id,
            vendorId: product.vendor_id,
            name: product.name,
            priceCents: product.price_cents,
            quantity: item.quantity,
            imageUrl: product.image_url,
          });
          totalCents += product.price_cents * item.quantity;
        }

        await client.query('COMMIT');
        res.json({ items: reserved, totalCents });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }),
  );

  router.post(
    '/internal/release',
    internalOnly,
    asyncHandler(async (req, res) => {
      const { items } = z
        .object({
          items: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1) })).min(1).max(100),
        })
        .parse(req.body);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const item of items) {
          await client.query(
            'UPDATE products SET stock = stock + $1, updated_at = now() WHERE id = $2',
            [item.quantity, item.productId],
          );
        }
        await client.query('COMMIT');
        res.json({ ok: true });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }),
  );

  return router;
}

export const CATALOG_DDL = DDL;

let app: Express | null = null;

export async function initCatalog(): Promise<Express> {
  if (app) return app;
  const pool = createPool('catalog');
  await waitForDatabase(pool);
  await migrate(pool, 'catalog', CATALOG_DDL);

  const service = express();
  service.use(cors({ origin: env('CORS_ORIGIN', '*') }));
  service.use(express.json({ limit: '1mb' }));
  service.use(
    buildCatalogRouter(pool, env('VENDORS_URL', `http://localhost:${env('VENDORS_PORT', '4002')}`)),
  );
  service.use(notFound);
  service.use(errorHandler);
  app = service;
  return service;
}
