import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const base = process.env.BASE_URL || 'http://localhost:8090';
assert.equal((await fetch(base + '/health/ready')).status, 200);
const login = await fetch(base + '/api/auth/login', {
  method: 'POST',
  headers: { Origin: base, 'X-Requested-With': 'Heron', 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'clerk@northstar.test', password: 'HeronDemo!2026' }),
});
assert.equal(login.status, 200);
const cookie = login.headers.get('set-cookie').split(';')[0];
const headers = { Cookie: cookie, Origin: base, 'X-Requested-With': 'Heron' };
const list = await (await fetch(base + '/api/invoices', { headers })).json();
assert.equal(list.items.length, 14);
const form = new FormData();
form.append(
  'file',
  new Blob([await readFile(new URL('../samples/sample-1.pdf', import.meta.url))], {
    type: 'application/pdf',
  }),
  'sample.pdf',
);
const uploaded = await fetch(base + '/api/invoices', { method: 'POST', headers, body: form });
assert.equal(uploaded.status, 201);
const { id } = await uploaded.json();
let processing = 'queued';
for (let n = 0; n < 30; n++) {
  const i = await (await fetch(base + '/api/invoices/' + id, { headers })).json();
  processing = i.processing;
  assert.notEqual(processing, 'failed');
  if (processing === 'complete') {
    assert.equal(i.invoice_number, 'KL-3307');
    assert.equal(i.total, 336000);
    break;
  }
  await new Promise((r) => setTimeout(r, 1000));
}
assert.equal(processing, 'complete');
console.log(
  JSON.stringify({
    fresh_install: 'passed',
    seed_invoices: list.items.length,
    local_pdf_extraction: 'passed',
  }),
);
