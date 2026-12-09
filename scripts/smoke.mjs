// Small end-to-end smoke test used by CI. It talks to a running app over HTTP.
// Usage: APP_URL=http://localhost:3000 node scripts/smoke.mjs
const base = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
let failures = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

async function json(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { accept: 'application/json', ...(options.headers ?? {}) },
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(`${path} -> ${response.status} ${text.slice(0, 200)}`);
  return data;
}

await check('health', async () => {
  const health = await json('/api/health');
  if (health.gateway !== 'ok') throw new Error('gateway not ok');
});

await check('public catalog', async () => {
  const result = await json('/api/catalog/products?limit=5');
  const items = Array.isArray(result) ? result : (result.products ?? result.items ?? []);
  if (items.length === 0) throw new Error('no products returned');
});

await check('shop list', async () => {
  const shops = await json('/api/vendors');
  const items = Array.isArray(shops) ? shops : (shops.vendors ?? shops.items ?? []);
  if (!Array.isArray(items) || items.length === 0) throw new Error('no shops returned');
});

await check('admin login and stats', async () => {
  const login = await json('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@bazaario.test', password: 'admin12345' }),
  });
  if (!login.token) throw new Error('no token');
  const stats = await json('/api/orders/admin/stats', {
    headers: { authorization: `Bearer ${login.token}` },
  });
  if (typeof stats !== 'object' || stats === null) throw new Error('no stats');
});

await check('storefront html', async () => {
  const response = await fetch(`${base}/`);
  const html = await response.text();
  if (!response.ok || !html.includes('<div id="root"')) throw new Error(`unexpected html (${response.status})`);
});

if (failures > 0) {
  console.error(`\n${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log('\nAll smoke checks passed');
