import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
const base = process.env.BASE_URL || 'http://localhost:8088';
const origin = process.env.TEST_ORIGIN || base;
const login = await fetch(base + '/api/auth/login', {
  method: 'POST',
  headers: { Origin: origin, 'X-Requested-With': 'Heron', 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@northstar.test', password: 'HeronDemo!2026' }),
});
assert.equal(login.status, 200, 'Demo login must succeed');
const cookie = login.headers.get('set-cookie').split(';')[0];
async function call(path, method = 'GET', data) {
  const started = performance.now();
  const response = await fetch(base + '/api' + path, {
    method,
    headers: {
      Cookie: cookie,
      Origin: origin,
      'X-Requested-With': 'Heron',
      'Content-Type': 'application/json',
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  assert.ok(response.ok, `${method} ${path} returned ${response.status}`);
  return { response, ms: performance.now() - started };
}
const list = await call('/invoices?limit=25');
const invoices = await list.response.json();
assert.equal(invoices.items.length, 25);
const next = await call('/invoices?limit=25&cursor=' + encodeURIComponent(invoices.next_cursor));
const page2 = await next.response.json();
assert.ok(!page2.items.some((i) => invoices.items.some((j) => j.id === i.id)));
const reports = await call('/manage/reports');
const report = await reports.response.json();
const count = report.summary.reduce((n, r) => n + Number(r.count), 0);
assert.ok(count >= 200000, 'Load the large dataset first');
const started = performance.now();
const { response } = await call('/manage/exports', 'POST', {});
const { id } = await response.json();
let ready = false;
while (performance.now() - started < 180000) {
  const { response } = await call('/manage/exports');
  const exports = await response.json();
  const status = exports.find((e) => e.id === id)?.status;
  if (status === 'ready') {
    ready = true;
    break;
  }
  assert.notEqual(status, 'failed', 'Export must succeed');
  await new Promise((r) => setTimeout(r, 500));
}
assert.ok(ready, 'Export must complete within three minutes');
const readyMs = performance.now() - started;
const download = await call(`/manage/exports/${id}/download`);
let bytes = 0,
  newlines = 0;
for await (const chunk of download.response.body) {
  bytes += chunk.length;
  for (const b of chunk) if (b === 10) newlines++;
}
assert.ok(newlines > 200000, 'CSV should contain the complete dataset');
console.log(
  JSON.stringify(
    {
      invoice_count: count,
      list_ms: Math.round(list.ms),
      next_page_ms: Math.round(next.ms),
      reports_ms: Math.round(reports.ms),
      export_ready_ms: Math.round(readyMs),
      csv_bytes: bytes,
      csv_rows: newlines - 1,
    },
    null,
    2,
  ),
);
await call('/auth/logout', 'POST');
