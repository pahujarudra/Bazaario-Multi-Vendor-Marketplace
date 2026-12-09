/**
 * Demo data for the marketplace. Used by `npm run seed` and, when
 * SEED_DEMO_DATA=true, once at boot of the single-process hosted app.
 * It is safe to run again: accounts, shops and products are upserted.
 */
import bcrypt from 'bcryptjs';
import type { Pool } from 'pg';
import { AUTH_DDL } from '@market/auth-service';
import { VENDORS_DDL } from '@market/vendors-service';
import { CATALOG_DDL } from '@market/catalog-service';
import { ORDERS_DDL } from '@market/orders-service';

async function initSchemas(pool: Pool): Promise<void> {
  await pool.query('CREATE SCHEMA IF NOT EXISTS auth');
  await pool.query('CREATE SCHEMA IF NOT EXISTS vendors');
  await pool.query('CREATE SCHEMA IF NOT EXISTS catalog');
  await pool.query('CREATE SCHEMA IF NOT EXISTS orders');
  for (const [schema, ddl] of [
    ['auth', AUTH_DDL],
    ['vendors', VENDORS_DDL],
    ['catalog', CATALOG_DDL],
    ['orders', ORDERS_DDL],
  ] as const) {
    const client = await pool.connect();
    try {
      await client.query(`SET search_path TO ${schema}, public`);
      await client.query(ddl);
    } finally {
      client.release();
    }
  }
}

async function upsertUser(
  pool: Pool,
  name: string,
  email: string,
  password: string,
  role: 'customer' | 'vendor' | 'admin',
): Promise<string> {
  const hash = await bcrypt.hash(password, 10);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO auth.users (name, email, password_hash, role)
     VALUES ($1, lower($2), $3, $4)
     ON CONFLICT (lower(email)) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = EXCLUDED.role
     RETURNING id`,
    [name, email, hash, role],
  );
  return result.rows[0].id;
}

async function upsertVendor(
  pool: Pool,
  userId: string,
  name: string,
  slug: string,
  description: string,
  logoUrl: string,
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `INSERT INTO vendors.vendors (user_id, name, slug, description, logo_url, status)
     VALUES ($1,$2,$3,$4,$5,'approved')
     ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, slug = EXCLUDED.slug,
       description = EXCLUDED.description, logo_url = EXCLUDED.logo_url, status = 'approved', updated_at = now()
     RETURNING id`,
    [userId, name, slug, description, logoUrl],
  );
  return result.rows[0].id;
}

async function upsertProduct(
  pool: Pool,
  input: {
    vendorId: string;
    name: string;
    description: string;
    priceCents: number;
    stock: number;
    category: string;
    imageUrl: string;
  },
): Promise<string> {
  const existing = await pool.query<{ id: string }>(
    'SELECT id FROM catalog.products WHERE vendor_id = $1 AND name = $2',
    [input.vendorId, input.name],
  );
  if (existing.rows[0]) {
    await pool.query(
      `UPDATE catalog.products SET description=$1, price_cents=$2, stock=$3, category=$4, image_url=$5,
         status='active', updated_at=now() WHERE id=$6`,
      [input.description, input.priceCents, input.stock, input.category, input.imageUrl, existing.rows[0].id],
    );
    return existing.rows[0].id;
  }
  const inserted = await pool.query<{ id: string }>(
    `INSERT INTO catalog.products (vendor_id, name, description, price_cents, stock, category, image_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [input.vendorId, input.name, input.description, input.priceCents, input.stock, input.category, input.imageUrl],
  );
  return inserted.rows[0].id;
}

export async function seedDemoData(pool: Pool): Promise<void> {
  await initSchemas(pool);

  await upsertUser(
    pool,
    'Marketplace Admin',
    process.env.ADMIN_EMAIL ?? 'admin@bazaario.test',
    process.env.ADMIN_PASSWORD ?? 'admin12345',
    'admin',
  );

  const mira = await upsertUser(pool, 'Mira Okafor', 'mira@bazaario.test', 'vendor1234', 'vendor');
  const theo = await upsertUser(pool, 'Theo Lindqvist', 'theo@bazaario.test', 'vendor1234', 'vendor');
  const june = await upsertUser(pool, 'June Park', 'june@bazaario.test', 'vendor1234', 'vendor');
  const sam = await upsertUser(pool, 'Sam Rivera', 'sam@bazaario.test', 'customer1234', 'customer');
  await upsertUser(pool, 'Alex Chen', 'alex@bazaario.test', 'customer1234', 'customer');

  const miraShop = await upsertVendor(
    pool,
    mira,
    'Mira Studio',
    'mira-studio',
    'Small-batch stoneware thrown and glazed in a one-person studio. Every piece is slightly different.',
    'https://picsum.photos/seed/bazaario-mira-shop/300/300',
  );
  const coffeeShop = await upsertVendor(
    pool,
    theo,
    'Northbound Coffee',
    'northbound-coffee',
    'Single-origin beans roasted weekly. We buy direct from three farms and roast light.',
    'https://picsum.photos/seed/bazaario-coffee-shop/300/300',
  );
  const paperShop = await upsertVendor(
    pool,
    june,
    'Paper & Pine',
    'paper-and-pine',
    'Risograph prints, notebooks and paper goods with a soft spot for forests and type.',
    'https://picsum.photos/seed/bazaario-paper-shop/300/300',
  );

  const products = [
    {
      vendorId: miraShop,
      name: 'Speckled breakfast bowl',
      description: 'A deep stoneware bowl with a speckled oat glaze. Dishwasher and microwave safe. About 15 cm across.',
      priceCents: 145000,
      stock: 14,
      category: 'Ceramics',
    },
    {
      vendorId: miraShop,
      name: 'Pour-over coffee set',
      description: 'Hand-thrown dripper and carafe in charcoal. The set makes two generous cups.',
      priceCents: 280000,
      stock: 6,
      category: 'Ceramics',
    },
    {
      vendorId: miraShop,
      name: 'Little pinch cup',
      description: 'A small cup for espresso or tea. Unglazed foot, glossy celadon inside.',
      priceCents: 65000,
      stock: 24,
      category: 'Ceramics',
    },
    {
      vendorId: miraShop,
      name: 'Wavy serving platter',
      description: 'An oval platter with a hand-pinched rim in warm cream. Built for shared meals.',
      priceCents: 195000,
      stock: 8,
      category: 'Home',
    },
    {
      vendorId: coffeeShop,
      name: 'Ethiopia Guji — whole bean',
      description: 'Washed heirloom varietals. Peach, jasmine and black tea. Roasted for filter.',
      priceCents: 85000,
      stock: 40,
      category: 'Coffee',
    },
    {
      vendorId: coffeeShop,
      name: 'Colombia Huila decaf',
      description: 'Sugarcane decaf with cocoa and plum. Tastes like a normal coffee, honestly.',
      priceCents: 78000,
      stock: 30,
      category: 'Coffee',
    },
    {
      vendorId: coffeeShop,
      name: 'House blend — 1 kg',
      description: 'Our everyday blend: chocolate, hazelnut and a long caramel finish. Whole bean.',
      priceCents: 240000,
      stock: 18,
      category: 'Coffee',
    },
    {
      vendorId: coffeeShop,
      name: 'Northbound travel mug',
      description: 'Double-walled steel mug with a matte green finish. 350 ml, fits most cup holders.',
      priceCents: 115000,
      stock: 22,
      category: 'Home',
    },
    {
      vendorId: coffeeShop,
      name: 'Filter papers, 100 pack',
      description: 'Unbleached cone filters for size 02 drippers. Compostable.',
      priceCents: 35000,
      stock: 60,
      category: 'Pantry',
    },
    {
      vendorId: paperShop,
      name: 'Forest grid risograph print',
      description: 'Two-colour risograph on 220 gsm paper. A2 size, shipped rolled in a tube. Edition of 120.',
      priceCents: 120000,
      stock: 19,
      category: 'Prints',
    },
    {
      vendorId: paperShop,
      name: 'Linen bound notebook',
      description: 'A5 notebook with 120 dotted pages and a lay-flat binding. Made with offcut linen.',
      priceCents: 75000,
      stock: 35,
      category: 'Stationery',
    },
    {
      vendorId: paperShop,
      name: 'Set of three letterpress cards',
      description: 'Blank cards with envelope, pressed on a vintage Heidelberg. Botanical drawings.',
      priceCents: 45000,
      stock: 50,
      category: 'Stationery',
    },
    {
      vendorId: paperShop,
      name: 'Pine calendar 2027',
      description: 'A slim wall calendar with twelve tree studies. Printed on recycled stock.',
      priceCents: 95000,
      stock: 27,
      category: 'Prints',
    },
    {
      vendorId: paperShop,
      name: 'Wrapped pencil set',
      description: 'Six cedar pencils in a printed paper wrap. HB graphite, made in small runs.',
      priceCents: 32000,
      stock: 42,
      category: 'Stationery',
    },
  ];

  const productIds: string[] = [];
  for (const product of products) {
    const slug = product.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    productIds.push(
      await upsertProduct(pool, {
        ...product,
        imageUrl: `https://picsum.photos/seed/bazaario-${slug}/800/600`,
      }),
    );
  }

  const orderCount = await pool.query<{ count: string }>('SELECT count(*)::text AS count FROM orders.orders');
  if (orderCount.rows[0].count === '0') {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO orders.orders (customer_id, customer_name, status, subtotal_cents, shipping_cents, total_cents,
         payment_method, shipping_name, shipping_address, shipping_city, shipping_zip)
       VALUES ($1,'Sam Rivera','paid',230000,0,230000,'card','Sam Rivera','14 Alder Lane','Pune','411001')
       RETURNING id`,
      [sam],
    );
    const orderId = inserted.rows[0].id;
    await pool.query(
      `INSERT INTO orders.order_items (order_id, vendor_id, vendor_name, product_id, product_name, unit_price_cents, quantity)
       VALUES ($1,$2,'Mira Studio',$3,'Speckled breakfast bowl',145000,1),
              ($1,$4,'Northbound Coffee',$5,'Ethiopia Guji — whole bean',85000,1)`,
      [orderId, miraShop, productIds[0], coffeeShop, productIds[4]],
    );
  }
}

export function seedCredentialsLine(): string {
  return [
    'Seed complete.',
    '  admin     admin@bazaario.test / admin12345',
    '  vendor    mira@bazaario.test / vendor1234',
    '  customer  sam@bazaario.test / customer1234',
  ].join('\n');
}
