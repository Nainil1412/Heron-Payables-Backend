import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import request from 'supertest';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { app } from '../src/app.js';
import { pool, rows, run } from '../src/infrastructure/database.js';
import { redis } from '../src/middleware/auth.js';
import { config } from '../src/config/environment.js';
const agents: Record<string, ReturnType<typeof request.agent>> = {};
let users: any[], supplier: number, organisation: number, otherInvoice: number;
let fixtureDocumentKey: string;
const post = (role: string, url: string, data: any) =>
  agents[role]!.post('/api' + url)
    .set('Origin', config.APP_ORIGIN)
    .set('X-Requested-With', 'Heron')
    .send(data);
const patch = (role: string, url: string, data: any) =>
  agents[role]!.patch('/api' + url)
    .set('Origin', config.APP_ORIGIN)
    .set('X-Requested-With', 'Heron')
    .send(data);
async function fixture(extra: Record<string, any> = {}) {
  const values = {
    org_id: organisation,
    supplier_id: supplier,
    uploaded_by: users.find((u) => u.role === 'Clerk').id,
    supplier_name: 'Test supplier',
    invoice_number: 'TEST-' + Date.now() + Math.random().toString(16).slice(2),
    invoice_date: '2026-11-01',
    terms: 'Net 30',
    currency: 'GBP',
    subtotal: 10000,
    tax: 0,
    total: 10000,
    category: 'Other',
    processing: 'complete',
    document_key: fixtureDocumentKey,
    ...extra,
  };
  const r = await run(
    'INSERT INTO invoices(' +
      Object.keys(values).join(',') +
      ') VALUES (' +
      Object.keys(values)
        .map(() => '?')
        .join(',') +
      ')',
    Object.values(values),
  );
  return r.insertId;
}
async function get(id: number, role = 'clerk') {
  const r = await agents[role]!.get('/api/invoices/' + id);
  expect(r.status).toBe(200);
  return r.body;
}
async function action(id: number, name: string, role = 'clerk', data: Record<string, any> = {}) {
  const i = await get(id, role);
  return post(role, `/invoices/${id}/actions`, { version: i.version, action: name, ...data });
}
beforeAll(async () => {
  await redis.eval(
    "for _,k in ipairs(redis.call('KEYS','login:*')) do redis.call('DEL',k) end return 1",
    0,
  );
  for (const role of ['admin', 'clerk', 'approver', 'approver2']) {
    agents[role] = request.agent(app);
    const r = await post(role, '/auth/login', {
      email: `${role}@yopmail.com`,
      password: 'HeronDemo!2026',
    });
    expect(r.status).toBe(200);
  }
  users = (await agents.admin!.get('/api/manage/users')).body;
  const me = (await agents.admin!.get('/api/me')).body;
  organisation = me.org_id;
  const [seedDocument] = await rows(
    'SELECT document_key FROM invoices WHERE org_id=? AND document_key LIKE ? ORDER BY id LIMIT 1',
    [organisation, `${organisation}/seed/%`],
  );
  expect(seedDocument).toBeDefined();
  fixtureDocumentKey = seedDocument.document_key;
  const createdSupplier = await post('admin', '/manage/suppliers', {
    name: 'Integration supplier ' + crypto.randomUUID(), iban: 'GB82WEST12345698765432',
  });
  expect(createdSupplier.status).toBe(201);
  supplier = createdSupplier.body.id;
  const [other] = await rows('SELECT id FROM invoices WHERE org_id<>? LIMIT 1', [organisation]);
  otherInvoice = other.id;
}, 30000);
afterAll(async () => {
  await redis.eval(
    "for _,k in ipairs(redis.call('KEYS','login:*')) do redis.call('DEL',k) end return 1",
    0,
  );
  redis.disconnect();
  await pool.end();
});
describe('authentication and tenant isolation', () => {
  it('requires a session', async () =>
    expect((await request(app).get('/api/invoices')).status).toBe(401));
  it('rejects a forged cookie', async () =>
    expect((await request(app).get('/api/me').set('Cookie', 'heron_session=fake')).status).toBe(
      401,
    ));
  it('uses HttpOnly SameSite cookies', async () => {
    const a = request.agent(app);
    const r = await a
      .post('/api/auth/login')
      .set('Origin', config.APP_ORIGIN)
      .set('X-Requested-With', 'Heron')
      .send({ email: 'clerk@yopmail.com', password: 'HeronDemo!2026' });
    expect(r.headers['set-cookie']![0]).toContain('HttpOnly');
    expect(r.headers['set-cookie']![0]).toContain('SameSite=Strict');
  });
  it('returns an email field error without creating a session', async () => {
    const r = await post('admin', '/auth/login', {
      email: 'absent@example.com',
      password: 'wrong',
    });
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({ error: 'Email is invalid.', field: 'email' });
    expect(r.headers['set-cookie']).toBeUndefined();
  });
  it('returns a password field error without creating a session', async () => {
    const r = await post('admin', '/auth/login', { email: 'admin@yopmail.com', password: 'wrong-password' });
    expect(r.status).toBe(401);
    expect(r.body).toMatchObject({ error: 'Password is invalid.', field: 'password' });
    expect(r.headers['set-cookie']).toBeUndefined();
  });
  it('blocks CSRF writes', async () =>
    expect(
      (await agents.admin!.post('/api/manage/keys').send({ name: 'bad', scope: 'write' })).status,
    ).toBe(403));
  it('cannot read another organisation invoice', async () =>
    expect((await agents.admin!.get('/api/invoices/' + otherInvoice)).status).toBe(404));
  it('cannot download another organisation document', async () =>
    expect((await agents.admin!.get('/api/invoices/' + otherInvoice + '/document')).status).toBe(
      404,
    ));
  it('cannot change another organisation invoice', async () =>
    expect(
      (
        await post('admin', `/invoices/${otherInvoice}/actions`, {
          version: 1,
          action: 'pay',
          reference: 'x',
        })
      ).status,
    ).toBe(404));
  it('approver cannot read an unassigned invoice', async () => {
    const id = await fixture();
    expect((await agents.approver!.get('/api/invoices/' + id)).status).toBe(404);
  });
  it('sets security headers', async () => {
    const r = await agents.admin!.get('/api/me');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });
});
describe('invoice workflow and concurrency', () => {
  it('refuses submission without a supplier', async () => {
    const id = await fixture({ supplier_id: null });
    expect((await action(id, 'submit')).status).toBe(400);
  });
  it('refuses submission with absent historical exchange rate', async () => {
    const id = await fixture({ currency: 'CHF' });
    const r = await action(id, 'submit');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('exchange rate');
  });
  it('uses rate on or before invoice date and snapshots it', async () => {
    await post('admin', '/manage/rates', { currency: 'CAD', rate_date: '2026-01-01', rate: '0.5' });
    await post('admin', '/manage/rates', { currency: 'CAD', rate_date: '2026-12-01', rate: '0.9' });
    const id = await fixture({ currency: 'CAD' });
    expect((await action(id, 'submit')).status).toBe(200);
    const i = await get(id);
    expect(i.base_total).toBe(5000);
    expect(Number(i.exchange_rate)).toBe(0.5);
  });
  it('prevents self-approval even for Admin', async () => {
    const uid = users.find((u) => u.role === 'Admin').id;
    const id = await fixture({ state: 'Pending approval', submitted_by: uid });
    await run('INSERT INTO approvals(invoice_id,user_id) VALUES (?,?)', [id, uid]);
    expect((await action(id, 'approve', 'admin')).status).toBe(403);
  });
  it('requires two distinct approvals for a large invoice', async () => {
    const id = await fixture({ subtotal: 600000, total: 600000 });
    expect((await action(id, 'submit')).status).toBe(200);
    expect((await action(id, 'approve', 'approver')).body.state).toBe('Pending approval');
    expect((await action(id, 'approve', 'approver')).status).toBe(403);
    expect((await action(id, 'approve', 'approver2')).body.state).toBe('Approved');
  });
  it('serializes concurrent decisions and returns 409 for stale version', async () => {
    const id = await fixture({ subtotal: 600000, total: 600000 });
    await action(id, 'submit');
    const i = await get(id, 'approver');
    const [a, b] = await Promise.all([
      post('approver', `/invoices/${id}/actions`, { version: i.version, action: 'approve' }),
      post('approver2', `/invoices/${id}/actions`, { version: i.version, action: 'approve' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const current = await get(id);
    expect(current.state).toBe('Pending approval');
  });
  it('requires a reason for holds', async () => {
    const id = await fixture();
    await action(id, 'submit');
    expect((await action(id, 'hold', 'approver')).status).toBe(400);
  });
  it('clears old approvals and re-evaluates on resubmission', async () => {
    const id = await fixture();
    await action(id, 'submit');
    await action(id, 'hold', 'approver', { comment: 'Check details' });
    expect((await get(id)).state).toBe('On hold');
    await action(id, 'submit');
    const i = await get(id);
    expect(i.state).toBe('Pending approval');
    expect(i.approvals.every((a: any) => a.decision === null)).toBe(true);
  });
  it('makes rejection final', async () => {
    const id = await fixture();
    await action(id, 'submit');
    await action(id, 'reject', 'approver', { comment: 'Duplicate' });
    expect((await action(id, 'submit')).status).toBe(409);
  });
  it('requires approval before scheduling and Admin role for payment', async () => {
    const id = await fixture();
    expect((await action(id, 'schedule', 'admin', { date: '2027-01-01' })).status).toBe(409);
    await action(id, 'submit');
    await action(id, 'approve', 'approver');
    expect((await action(id, 'schedule', 'clerk', { date: '2027-01-01' })).status).toBe(403);
    expect((await action(id, 'schedule', 'admin', { date: '2027-01-01' })).status).toBe(200);
    expect((await action(id, 'pay', 'clerk', { reference: 'pay' })).status).toBe(403);
    expect((await action(id, 'pay', 'admin', { reference: 'pay' })).status).toBe(200);
    expect((await action(id, 'pay', 'admin', { reference: 'pay-again' })).status).toBe(409);
  });
  it('protects edits with optimistic locking', async () => {
    const id = await fixture();
    const i = await get(id);
    const b = {
      version: i.version,
      supplier_id: supplier,
      invoice_number: i.invoice_number,
      invoice_date: i.invoice_date,
      terms: i.terms,
      currency: 'GBP',
      subtotal: '100.00',
      tax: '0.00',
      total: '100.00',
      category: 'Other',
    };
    expect((await patch('clerk', '/invoices/' + id, b)).status).toBe(200);
    expect((await patch('clerk', '/invoices/' + id, b)).status).toBe(409);
  });
  it('rejects invalid PDF uploads', async () => {
    const r = await agents
      .clerk!.post('/api/invoices')
      .set('Origin', config.APP_ORIGIN)
      .set('X-Requested-With', 'Heron')
      .attach('file', Buffer.from('not pdf'), {
        filename: 'evil.pdf',
        contentType: 'application/pdf',
      });
    expect(r.status).toBe(400);
  });
  it('rejects PDF upload by approver', async () =>
    expect((await post('approver', '/invoices', {})).status).toBe(403));
});
describe('administration and API security', () => {
  it('serves real fixture PDFs and reports a missing document without exposing storage details', async () => {
    const id = await fixture();
    try {
      const document = await agents.admin!.get(`/api/invoices/${id}/document`);
      expect(document.status).toBe(200);
      expect(document.headers['content-type']).toContain('application/pdf');
      expect(Buffer.from(document.body).subarray(0, 5).toString()).toBe('%PDF-');
      await run('UPDATE invoices SET document_key=? WHERE id=?',
        [`${organisation}/missing-${crypto.randomUUID()}.pdf`, id]);
      const missing = await agents.admin!.get(`/api/invoices/${id}/document`);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ error: 'The original PDF is unavailable. Contact your administrator.' });
    } finally {
      await run('DELETE FROM invoices WHERE id=?', [id]);
    }
  });
  it('never returns bank data to Clerks', async () => {
    const r = await agents.clerk!.get('/api/manage/suppliers');
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain('bank');
    expect(
      (await agents.clerk!.get(`/api/manage/suppliers/${supplier}/bank?invoice_id=1`)).status,
    ).toBe(403);
  });
  it('limits Admin bank reveal to an invoice being paid', async () => {
    const id = await fixture();
    expect(
      (await agents.admin!.get(`/api/manage/suppliers/${supplier}/bank?invoice_id=${id}`)).status,
    ).toBe(404);
    await run("UPDATE invoices SET state='Approved' WHERE id=?", [id]);
    const r = await agents.admin!.get(`/api/manage/suppliers/${supplier}/bank?invoice_id=${id}`);
    expect(r.status).toBe(200);
    expect(r.body.iban).toBe('GB82WEST12345698765432');
  });
  it('rejects invalid supplier IBAN', async () =>
    expect((await post('clerk', '/manage/suppliers', { name: 'Bad', iban: 'bad' })).status).toBe(
      400,
    ));
  it('blocks Clerk rule, key, settings and report access', async () => {
    for (const url of ['/manage/rules', '/manage/keys', '/manage/reports', '/manage/audit'])
      expect((await agents.clerk!.get('/api' + url)).status).toBe(403);
  });
  it('rejects webhook metadata SSRF', async () =>
    expect(
      (
        await post('admin', '/manage/webhooks', {
          url: 'https://169.254.169.254',
          events: ['invoice.paid'],
        })
      ).status,
    ).toBe(400));
  it('enforces read-only API scope and revocation', async () => {
    const k = (await post('admin', '/manage/keys', { name: 'Integration test', scope: 'read' }))
      .body;
    const a = request(app);
    expect((await a.get('/api/v1/invoices').set('Authorization', 'Bearer ' + k.key)).status).toBe(
      200,
    );
    expect((await a.post('/api/v1/invoices').set('Authorization', 'Bearer ' + k.key)).status).toBe(
      403,
    );
    await agents
      .admin!.delete('/api/manage/keys/' + k.id)
      .set('Origin', config.APP_ORIGIN)
      .set('X-Requested-With', 'Heron');
    expect((await a.get('/api/v1/invoices').set('Authorization', 'Bearer ' + k.key)).status).toBe(
      401,
    );
  });
  it('paginates without repeats and refuses tampered cursors', async () => {
    const r = await agents.admin!.get('/api/invoices?limit=2');
    expect(r.body.items).toHaveLength(2);
    const second = await agents.admin!.get(
      '/api/invoices?limit=2&cursor=' + encodeURIComponent(r.body.next_cursor),
    );
    expect(second.status).toBe(200);
    expect(second.body.items[0].id).not.toBe(r.body.items[0].id);
    expect((await agents.admin!.get('/api/invoices?cursor=tampered')).status).toBe(400);
  });
  it('rejects SQL injection in filters', async () =>
    expect((await agents.admin!.get('/api/invoices?supplier=1%20OR%201=1')).status).toBe(400));
  it('writes immutable action audit with actor identity', async () => {
    const id = await fixture();
    await action(id, 'submit');
    const [a] = await rows(
      "SELECT actor,data FROM audit WHERE entity_type='invoice' AND entity_id=? AND action='submit'",
      [id],
    );
    expect(a.actor).toContain('user:');
    expect(a.data).toBeTruthy();
  });
});
describe('additional business boundaries', () => {
  it('reassigns pending approvals without losing completed decisions', async () => {
    const id = await fixture({ subtotal: 600000, total: 600000 });
    await action(id, 'submit');
    await action(id, 'approve', 'approver');
    const admin = users.find((u) => u.role === 'Admin');
    expect((await action(id, 'reassign', 'admin', { users: [admin.id] })).status).toBe(200);
    const i = await get(id, 'admin');
    expect(
      i.approvals.find(
        (a: any) => a.user_id === users.find((u) => u.email === 'approver@yopmail.com').id,
      ).decision,
    ).toBe('approve');
    expect((await action(id, 'approve', 'admin')).body.state).toBe('Approved');
  });
  it('refuses a rule with too few eligible people', async () => {
    const r = await run(
      'INSERT INTO approval_rules(org_id,name,position,definition) VALUES (?,?,?,?)',
      [
        organisation,
        'Integration impossible',
        -100,
        JSON.stringify({
          logic: 'AND',
          conditions: [{ field: 'category', op: 'equals', value: 'Other' }],
          outcome: 'approve',
          count: 3,
          group: 'approvers',
          users: [],
          priority: 'Urgent',
        }),
      ],
    );
    try {
      const id = await fixture();
      const result = await action(id, 'submit');
      expect(result.status).toBe(400);
      expect(result.body.error).toContain('eligible');
      expect((await get(id)).state).toBe('Received');
    } finally {
      await run('DELETE FROM approval_rules WHERE id=?', [r.insertId]);
    }
  });
  it('automatically rejects with a reason and snapshots the deciding rule', async () => {
    const r = await run(
      'INSERT INTO approval_rules(org_id,name,position,definition) VALUES (?,?,?,?)',
      [
        organisation,
        'Integration reject',
        -100,
        JSON.stringify({
          logic: 'AND',
          conditions: [{ field: 'category', op: 'equals', value: 'Other' }],
          outcome: 'reject',
          count: 1,
          group: 'approvers',
          users: [],
          priority: 'Urgent',
          reason: 'Policy test',
        }),
      ],
    );
    try {
      const id = await fixture();
      expect((await action(id, 'submit')).body.state).toBe('Rejected');
      const i = await get(id);
      expect(i.rule_snapshot.reason).toBe('Policy test');
      expect(i.rule_snapshot.id).toBe(r.insertId);
    } finally {
      await run('DELETE FROM approval_rules WHERE id=?', [r.insertId]);
    }
  });
  it('locks historical base currency after submission', async () =>
    expect(
      (
        await patch('admin', '/manage/organisation', {
          timezone: 'Europe/London',
          base_currency: 'EUR',
          default_terms: 'Net 30',
        })
      ).status,
    ).toBe(409));
  it('refuses removal of the final active Admin', async () => {
    const u = users.find((u) => u.role === 'Admin');
    expect(
      (
        await patch('admin', '/manage/users/' + u.id, {
          name: u.name,
          role: 'Clerk',
          timezone: u.timezone,
          active: true,
        })
      ).status,
    ).toBe(400);
  });
  it('returns 429 for an exhausted API key across the shared limiter', async () => {
    const k = (await post('admin', '/manage/keys', { name: 'Limit test', scope: 'read' })).body;
    await redis.set(`key:${k.id}`, 120, 'EX', 60);
    const r = await request(app)
      .get('/api/v1/invoices')
      .set('Authorization', 'Bearer ' + k.key);
    expect(r.status).toBe(429);
    expect(r.headers['retry-after']).toBe('60');
  });
  it('rejects oversized files before storage', async () => {
    const r = await agents
      .clerk!.post('/api/invoices')
      .set('Origin', config.APP_ORIGIN)
      .set('X-Requested-With', 'Heron')
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), {
        filename: 'large.pdf',
        contentType: 'application/pdf',
      });
    expect(r.status).toBe(413);
  });
  it('isolates exports between users', async () => {
    const r = await post('clerk', '/manage/exports', {});
    expect(r.status).toBe(202);
    expect((await agents.admin!.get(`/api/manage/exports/${r.body.id}/download`)).status).toBe(404);
  });
  it('calculates report buckets, monthly spend and average payment time', async () => {
    const before = (await agents.admin!.get('/api/manage/reports?from=2027-06-01&to=2027-06-01'))
      .body;
    const priorAged = Number(before.aged.find((a: any) => a.bucket === 'Over 90')?.amount ?? 0);
    const priorSpend = Number(before.spend.find((s: any) => s.category === 'Other')?.amount ?? 0);
    await fixture({
      invoice_date: '2027-06-01',
      state: 'Approved',
      base_total: 10000,
      due_date: '2020-01-01',
    });
    await fixture({
      invoice_date: '2027-06-01',
      state: 'Paid',
      base_total: 20000,
      received_at: '2026-01-01 00:00:00',
      paid_at: '2026-01-03 12:00:00',
    });
    const r = await agents.admin!.get('/api/manage/reports?from=2027-06-01&to=2027-06-01');
    expect(r.status).toBe(200);
    expect(Number(r.body.aged.find((a: any) => a.bucket === 'Over 90').amount)).toBe(
      priorAged + 10000,
    );
    expect(Number(r.body.spend.find((s: any) => s.category === 'Other').amount)).toBe(
      priorSpend + 30000,
    );
    expect(Number(r.body.average_days)).toBe(2.5);
  });
});
describe('historical visibility', () => {
  it('keeps a prior decision visible after resubmission to another approval pool', async () => {
    const id = await fixture();
    await action(id, 'submit');
    await action(id, 'hold', 'approver', { comment: 'Please verify' });
    const admin = users.find((u) => u.role === 'Admin');
    const r = await run(
      'INSERT INTO approval_rules(org_id,name,position,definition) VALUES (?,?,?,?)',
      [
        organisation,
        'History visibility test',
        -100,
        JSON.stringify({
          logic: 'AND',
          conditions: [{ field: 'category', op: 'equals', value: 'Other' }],
          outcome: 'approve',
          count: 1,
          group: 'named',
          users: [admin.id],
          priority: 'Normal',
        }),
      ],
    );
    try {
      expect((await action(id, 'submit')).status).toBe(200);
      expect((await agents.approver!.get('/api/invoices/' + id)).status).toBe(200);
      const result = await agents.approver!.get(
        '/api/invoices?search=' + encodeURIComponent((await get(id)).invoice_number),
      );
      expect(result.body.items.some((i: any) => i.id === id)).toBe(true);
    } finally {
      await run('DELETE FROM approval_rules WHERE id=?', [r.insertId]);
    }
  });
});

describe('partner API contracts', () => {
  it('uploads PDFs through a write key and refuses duplicate external references', async () => {
    const k = (await post('admin', '/manage/keys', { name: 'Partner upload', scope: 'write' }))
      .body;
    const file = await readFile(new URL('../samples/sample-1.pdf', import.meta.url));
    const external = 'partner-' + Date.now();
    const upload = () =>
      request(app)
        .post('/api/v1/invoices')
        .set('Authorization', 'Bearer ' + k.key)
        .field('external_reference', external)
        .attach('file', file, { filename: 'invoice.pdf', contentType: 'application/pdf' });
    const first = await upload();
    expect(first.status).toBe(201);
    expect(first.body.id).toBeGreaterThan(0);
    expect((await upload()).status).toBe(409);
  });
  it('records payment through a write key and audits which key made the change', async () => {
    const k = (await post('admin', '/manage/keys', { name: 'Partner payment', scope: 'write' }))
      .body;
    const id = await fixture({
      state: 'Scheduled',
      scheduled_date: '2027-01-01',
      pay_amount: 10000,
    });
    const r = await request(app)
      .post(`/api/v1/invoices/${id}/payment`)
      .set('Authorization', 'Bearer ' + k.key)
      .send({ version: 1, payment_reference: 'PARTNER-BANK-123' });
    expect(r.status).toBe(200);
    expect(r.body.state).toBe('Paid');
    const [entry] = await rows(
      "SELECT actor FROM audit WHERE entity_type='invoice' AND entity_id=? AND action='pay'",
      [id],
    );
    expect(entry.actor).toBe('key:' + k.id);
  });
  it('normalizes changed-since offsets to UTC', async () => {
    const before = await fixture({ updated_at: '2026-12-14 18:00:00' });
    const after = await fixture({ updated_at: '2026-12-14 20:00:00' });
    const k = (await post('admin', '/manage/keys', { name: 'Partner sync', scope: 'read' })).body;
    const r = await request(app)
      .get(
        '/api/v1/invoices?since=' + encodeURIComponent('2026-12-15T00:00:00+05:30') + '&limit=100',
      )
      .set('Authorization', 'Bearer ' + k.key);
    expect(r.status).toBe(200);
    expect(r.body.items.some((i: any) => i.id === after)).toBe(true);
    expect(r.body.items.some((i: any) => i.id === before)).toBe(false);
  });
});

describe('nullable keyset pagination', () => {
  it('pages tied and missing dates exactly once in both sort directions', async () => {
    const prefix = 'NULL-CURSOR-' + Date.now();
    const ids: number[] = [];
    for (const [n, date] of [null, null, '2027-01-01', '2027-01-01', '2027-01-02'].entries())
      ids.push(await fixture({ invoice_number: prefix + '-' + n, invoice_date: date }));
    for (const direction of ['asc', 'desc']) {
      let cursor = '';
      const seen: number[] = [];
      do {
        const q = new URLSearchParams({
          limit: '2',
          sort: 'invoice_date',
          direction,
          search: prefix,
          ...(cursor ? { cursor } : {}),
        });
        const r = await agents.admin!.get('/api/invoices?' + q);
        expect(r.status).toBe(200);
        seen.push(...r.body.items.map((i: any) => i.id));
        cursor = r.body.next_cursor;
      } while (cursor);
      expect(seen).toEqual(direction === 'asc' ? ids : [...ids].reverse());
    }
  });
});

describe('public pagination filters', () => {
  it('preserves state, limit and cursor query parameters', async () => {
    const k = (await post('admin', '/manage/keys', { name: 'Partner cursor', scope: 'read' })).body;
    const fetch = (query: string) =>
      request(app)
        .get('/api/v1/invoices?' + query)
        .set('Authorization', 'Bearer ' + k.key);
    const first = await fetch('state=Received&limit=2');
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.items.every((i: any) => i.state === 'Received')).toBe(true);
    const next = await fetch(
      'state=Received&limit=2&cursor=' + encodeURIComponent(first.body.next_cursor),
    );
    expect(next.status).toBe(200);
    expect(next.body.items).toHaveLength(2);
    expect(next.body.items[0].id).not.toBe(first.body.items[0].id);
    expect((await fetch('cursor=bad')).status).toBe(400);
  });
});
describe('complete audit navigation', () => {
  it('pages earlier invoice and organisation history without crossing tenants', async () => {
    const id = await fixture();
    await action(id, 'submit');
    await action(id, 'hold', 'approver', { comment: 'Audit paging test' });
    const i = await get(id);
    const latest = i.history[0].id;
    const earlier = await agents.clerk!.get(`/api/invoices/${id}/history?before=${latest}`);
    expect(earlier.status).toBe(200);
    expect(earlier.body.length).toBeGreaterThan(0);
    expect(earlier.body.every((h: any) => h.id < latest && h.entity_id === id)).toBe(true);
    expect(
      (await agents.admin!.get(`/api/invoices/${otherInvoice}/history?before=${latest}`)).status,
    ).toBe(404);
    const page = await agents.admin!.get('/api/manage/audit?before=' + latest);
    expect(page.status).toBe(200);
    expect(page.body.every((h: any) => h.id < latest && h.org_id === organisation)).toBe(true);
  });
});

describe('request size and multipart boundaries', () => {
  it('returns 413 for an oversized JSON request', async () => {
    const r = await post('clerk', '/invoices', { payload: 'x'.repeat(70000) });
    expect(r.status).toBe(413);
  });
  it('returns 400 for unexpected multipart fields', async () => {
    const r = await agents
      .clerk!.post('/api/invoices')
      .set('Origin', config.APP_ORIGIN)
      .set('X-Requested-With', 'Heron')
      .attach('unexpected', Buffer.from('%PDF-1.4'), {
        filename: 'invoice.pdf',
        contentType: 'application/pdf',
      });
    expect(r.status).toBe(400);
  });
});
describe('early upload throttling', () => {
  it('rejects an exhausted upload quota before multipart parsing', async () => {
    await redis.set(`upload:${organisation}`, 30, 'EX', 60);
    try {
      const r = await agents
        .clerk!.post('/api/invoices')
        .set('Origin', config.APP_ORIGIN)
        .set('X-Requested-With', 'Heron')
        .attach('unexpected', Buffer.from('not a PDF'), {
          filename: 'bad.txt',
          contentType: 'text/plain',
        });
      expect(r.status).toBe(429);
      expect(r.headers['retry-after']).toBe('60');
    } finally {
      await redis.del(`upload:${organisation}`);
    }
  });
});
describe('runtime recovery contracts', () => {
  it('applies versioned migrations idempotently on an existing database', async () => {
    const { migrate } = await import('../src/migrate.js');
    const c = await pool.getConnection();
    try {
      await migrate(c);
      await migrate(c);
      const applied = await rows('SELECT version FROM schema_migrations ORDER BY version');
      expect(applied.map((r: any) => r.version)).toEqual([
        '001-initial.sql',
        '002-worker-claim-token.sql',
      ]);
    } finally {
      c.release();
    }
  });
  it('fences a stale worker against a real reclaimed database row', async () => {
    const { updateOwned } = await import('../src/jobs/ownership.js');
    const r = await run(
      "INSERT INTO jobs(org_id,kind,payload,status,claim_token,locked_at) VALUES (?,'test','{}','running','original',UTC_TIMESTAMP(3))",
      [organisation],
    );
    try {
      await run("UPDATE jobs SET claim_token='reclaimed' WHERE id=?", [r.insertId]);
      expect(
        await updateOwned(run, { id: r.insertId, claim_token: 'original' }, "status='done'"),
      ).toBe(false);
      expect(
        await updateOwned(run, { id: r.insertId, claim_token: 'original' }, "status='pending'"),
      ).toBe(false);
      const [current] = await rows('SELECT status,claim_token FROM jobs WHERE id=?', [r.insertId]);
      expect(current).toMatchObject({ status: 'running', claim_token: 'reclaimed' });
      expect(
        await updateOwned(
          run,
          { id: r.insertId, claim_token: 'reclaimed' },
          "status='done',claim_token=NULL",
        ),
      ).toBe(true);
    } finally {
      await run('DELETE FROM jobs WHERE id=?', [r.insertId]);
    }
  });
  it('atomically caps and expires connection leases using real Redis Lua', async () => {
    const { acquireConnection, renewConnection, MAX_CONNECTIONS, CONNECTION_TTL_MS } =
      await import('../src/live/connections.js');
    const key = 'test-live:' + Date.now();
    try {
      const results = await Promise.all(
        Array.from({ length: MAX_CONNECTIONS + 1 }, (_, n) =>
          acquireConnection(redis, key, 'connection-' + n, 1000),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(MAX_CONNECTIONS);
      expect(await renewConnection(redis, key, 'connection-0', 1001)).toBe(true);
      expect(await acquireConnection(redis, key, 'replacement', 1002 + CONNECTION_TTL_MS)).toBe(
        true,
      );
      expect(await renewConnection(redis, key, 'connection-0', 1003 + CONNECTION_TTL_MS)).toBe(
        false,
      );
    } finally {
      await redis.del(key);
    }
  });
  it('caps actual concurrent SSE streams and releases them on disconnect', async () => {
    const { createServer } = await import('node:http');
    const { token, hash } = await import('../src/security/cryptography.js');
    const raw = token();
    const u = await run(
      "INSERT INTO users(org_id,name,email,password,role,timezone) VALUES (?,'SSE fixture',?,'unused','Clerk','UTC')",
      [organisation, 'sse-' + raw.slice(0, 12) + '@example.test'],
    );
    await run(
      'INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))',
      [hash(raw), u.insertId],
    );
    const server = createServer(app);
    const controllers: AbortController[] = [];
    const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
    const streams: Response[] = [];
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address() as { port: number };
    try {
      for (let n = 0; n < 8; n++) {
        const c = new AbortController();
        controllers.push(c);
        const response = await fetch(`http://127.0.0.1:${address.port}/api/events`, {
          headers: { Cookie: 'heron_session=' + raw },
          signal: c.signal,
        });
        expect(response.status).toBe(200);
        streams.push(response);
        const reader = response.body!.getReader();
        readers.push(reader);
        expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: connected');
        expect(await redis.zcard(`live-connections:${organisation}:${u.insertId}`)).toBe(n + 1);
      }
      const rejected = await fetch(`http://127.0.0.1:${address.port}/api/events`, {
        headers: { Cookie: 'heron_session=' + raw },
      });
      expect(streams).toHaveLength(8);
      expect(rejected.status).toBe(429);
      expect(rejected.headers.get('retry-after')).toBe('15');
    } finally {
      for (const c of controllers) c.abort();
      for (const reader of readers) reader.releaseLock();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      for (let n = 0; n < 20; n++) {
        if ((await redis.zcard(`live-connections:${organisation}:${u.insertId}`)) === 0) break;
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(await redis.zcard(`live-connections:${organisation}:${u.insertId}`)).toBe(0);
      await run('DELETE FROM users WHERE id=?', [u.insertId]);
      await redis.del(`live-connections:${organisation}:${u.insertId}`);
    }
  }, 15000);
});
