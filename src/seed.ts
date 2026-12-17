import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { pool, rows, run, tx, audit } from './infrastructure/database.js';
import { passwordHash, encrypt } from './security/cryptography.js';
import { ensureBucket, putObject } from './infrastructure/object-storage.js';
import { dueDate, extract, money } from './domain/invoice.js';
import { PDFParse } from 'pdf-parse';
await ensureBucket();
const password = passwordHash('HeronDemo!2026');
if (process.argv.includes('--large')) {
  const [o] = await rows('SELECT id FROM organisations ORDER BY id LIMIT 1');
  if (!o) throw new Error('Run seed first');
  const [s] = await rows('SELECT id FROM suppliers WHERE org_id=? LIMIT 1', [o.id]);
  const [u] = await rows("SELECT id FROM users WHERE org_id=? AND role='Clerk' LIMIT 1", [o.id]);
  const start = performance.now();
  const [existing] = await rows(
    "SELECT COUNT(*) n FROM invoices WHERE org_id=? AND external_reference LIKE 'bulk-%'",
    [o.id],
  );
  if (existing.n >= 200000) {
    console.log('200,000 bulk invoices already loaded');
    process.exit(0);
  }
  const sampleKey = `${o.id}/seed/sample-1.pdf`;
  const dates = Array.from({ length: 297 }, (_, n) => {
    const invoice = `2026-${String(1 + (n % 11)).padStart(2, '0')}-${String(1 + (n % 27)).padStart(2, '0')}`;
    return { invoice, due: dueDate(invoice, 'Net 30') };
  });
  let count = 0;
  for (let offset = 0; offset < 200000; offset += 1000) {
    const values = [];
    for (let n = offset; n < offset + 1000; n++) {
      const state = ['Received', 'Pending approval', 'Approved', 'Scheduled', 'Paid'][n % 5]!;
      const date = dates[n % dates.length]!;
      const total = 10000 + (n % 90000);
      const received = date.invoice + ' 09:00:00';
      values.push([
        o.id,
        s.id,
        u.id,
        state === 'Received' ? null : u.id,
        `bulk-${n}`,
        `BULK-${String(n).padStart(6, '0')}`,
        'Kingsway Legal LLP',
        date.invoice,
        'Net 30',
        'GBP',
        total,
        0,
        total,
        state === 'Received' ? null : total,
        state === 'Received' ? null : '1.00000000',
        ['Software', 'Utilities', 'Professional services', 'Office supplies', 'Travel', 'Other'][
          n % 6
        ],
        state,
        'complete',
        sampleKey,
        date.due,
        ['Scheduled', 'Paid'].includes(state) ? date.due : null,
        ['Scheduled', 'Paid'].includes(state) ? total : null,
        state === 'Paid' ? date.due + ' 10:00:00' : null,
        state === 'Paid' ? `BULK-PAY-${n}` : null,
        received,
        state === 'Received'
          ? null
          : JSON.stringify({
              id: 0,
              name: 'Default: one approver',
              count: 1,
              group: 'approvers',
              priority: 'Normal',
            }),
      ]);
    }
    const [r]: any = await pool.query(
      'INSERT IGNORE INTO invoices(org_id,supplier_id,uploaded_by,submitted_by,external_reference,invoice_number,supplier_name,invoice_date,terms,currency,subtotal,tax,total,base_total,exchange_rate,category,state,processing,document_key,due_date,scheduled_date,pay_amount,paid_at,payment_reference,received_at,rule_snapshot) VALUES ?',
      [values],
    );
    count += r.affectedRows;
    if (offset % 20000 === 0) console.log(`Loaded ${offset + 1000}/200000`);
  }
  const [approver] = await rows(
    "SELECT id FROM users WHERE org_id=? AND role='Approver' ORDER BY id LIMIT 1",
    [o.id],
  );
  await run(
    "INSERT IGNORE INTO approvals(invoice_id,user_id,decision,decided_at) SELECT id,?,IF(state='Pending approval',NULL,'approve'),IF(state='Pending approval',NULL,received_at) FROM invoices WHERE org_id=? AND external_reference LIKE 'bulk-%' AND state<>'Received'",
    [approver.id, o.id],
  );
  console.log(
    `${count} invoices inserted in ${((performance.now() - start) / 1000).toFixed(1)} seconds`,
  );
  await pool.end();
  process.exit(0);
}
const samples: ({ buffer: Buffer } & ReturnType<typeof extract>)[] = [];
for (let n = 1; n <= 3; n++) {
  const buffer = await readFile(new URL(`../samples/sample-${n}.pdf`, import.meta.url));
  const p = new PDFParse({ data: buffer });
  const text = await p.getText();
  await p.destroy();
  samples.push({ buffer, ...extract(text.text) });
}
await tx(async (db) => {
  for (const [index, name] of ['Northstar Studio', 'Juniper Group'].entries()) {
    const [existing] = await rows('SELECT id FROM organisations WHERE name=?', [name], db);
    if (existing) {
      for (const label of ['admin', 'clerk', 'approver', 'approver2'])
        await run('UPDATE users SET email=? WHERE org_id=? AND email=?',
          [`${label}${index ? '.juniper' : ''}@yopmail.com`, existing.id,
           `${label}@${index ? 'juniper' : 'northstar'}.test`], db);
      console.log(`${name} already seeded`);
      continue;
    }
    const o = await run(
      'INSERT INTO organisations(name,timezone,base_currency,default_terms) VALUES (?,?,?,?)',
      [name, index ? 'Europe/Berlin' : 'Europe/London', 'GBP', 'Net 30'],
      db,
    );
    const org = o.insertId;
    const users: Record<string, number> = {};
    for (const [label, role, full] of [
      ['admin', 'Admin', 'Alex Morgan'],
      ['clerk', 'Clerk', 'Jamie Chen'],
      ['approver', 'Approver', 'Sam Rivera'],
      ['approver2', 'Approver', 'Taylor Reed'],
    ] as const) {
      const u = await run(
        'INSERT INTO users(org_id,name,email,password,role,timezone) VALUES (?,?,?,?,?,?)',
        [
          org,
          full,
          `${label}${index ? '.juniper' : ''}@yopmail.com`,
          password,
          role,
          'Europe/London',
        ],
        db,
      );
      users[label] = u.insertId;
    }
    for (const [currency, rate] of [
      ['USD', '0.79'],
      ['EUR', '0.86'],
      ['INR', '0.0094'],
    ])
      await run(
        'INSERT INTO exchange_rates(org_id,currency,rate_date,rate) VALUES (?,?,?,?)',
        [org, currency, '2020-01-01', rate],
        db,
      );
    const rule = {
      logic: 'AND',
      conditions: [{ field: 'amount', op: 'greater_than', value: 5000 }],
      outcome: 'approve',
      count: 2,
      group: 'approvers',
      users: [],
      priority: 'High',
    };
    await run(
      'INSERT INTO approval_rules(org_id,name,position,definition) VALUES (?,?,?,?)',
      [org, 'Large invoices · two approvals', 0, JSON.stringify(rule)],
      db,
    );
    await run(
      'INSERT INTO approval_rules(org_id,name,position,definition) VALUES (?,?,?,?)',
      [
        org,
        'Software · normal approval',
        1,
        JSON.stringify({
          ...rule,
          conditions: [{ field: 'category', op: 'equals', value: 'Software' }],
          count: 1,
          priority: 'Normal',
        }),
      ],
      db,
    );
    const suppliers: number[] = [];
    for (const s of samples) {
      const r = await run(
        'INSERT INTO suppliers(org_id,name,bank) VALUES (?,?,?)',
        [org, s.values.supplier_name, encrypt('GB82WEST12345698765432')],
        db,
      );
      suppliers.push(r.insertId);
    }
    for (let n = 0; n < 14; n++) {
      const s = samples[n % 3]!;
      const key = `${org}/seed/sample-${(n % 3) + 1}.pdf`;
      await putObject(key, s.buffer, 'application/pdf');
      const state = [
        'Received',
        'Pending approval',
        'On hold',
        'Rejected',
        'Approved',
        'Scheduled',
        'Paid',
      ][n % 7]!;
      const v = s.values;
      const total = money(v.total!);
      const rate = v.currency === 'EUR' ? 0.86 : v.currency === 'USD' ? 0.79 : 1;
      const number = n < 3 ? v.invoice_number : `DEMO-${org}-${n + 1}`;
      const i = await run(
        'INSERT INTO invoices(org_id,supplier_id,uploaded_by,submitted_by,invoice_number,supplier_name,invoice_date,terms,currency,subtotal,tax,total,base_total,exchange_rate,category,state,processing,confidence,document_key,due_date,scheduled_date,pay_amount,paid_at,payment_reference,received_at,rule_snapshot) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [
          org,
          suppliers[n % 3],
          users.clerk,
          state === 'Received' ? null : users.clerk,
          number,
          v.supplier_name,
          v.invoice_date,
          v.terms,
          v.currency,
          v.subtotal ? money(v.subtotal) : total - money(v.tax!),
          money(v.tax!),
          total,
          state === 'Received' ? null : Math.round(total * rate),
          rate,
          v.category,
          state,
          'complete',
          JSON.stringify(s.confidence),
          key,
          dueDate(v.invoice_date!, v.terms!),
          ['Scheduled', 'Paid'].includes(state) ? '2026-12-20' : null,
          ['Scheduled', 'Paid'].includes(state) ? total : null,
          state === 'Paid' ? '2026-12-10 12:00:00' : null,
          state === 'Paid' ? `PAY-${n}` : null,
          '2026-11-30 09:00:00',
          JSON.stringify({ name: 'Default: one approver', count: 1 }),
        ],
        db,
      );
      if (state !== 'Received') {
        await run(
          'INSERT INTO approvals(invoice_id,user_id,decision,comment,decided_at) VALUES (?,?,?,?,?)',
          [
            i.insertId,
            users.approver,
            ['Approved', 'Scheduled', 'Paid'].includes(state)
              ? 'approve'
              : state === 'Rejected'
                ? 'reject'
                : state === 'On hold'
                  ? 'hold'
                  : null,
            state === 'On hold'
              ? 'Please confirm the supplier details'
              : state === 'Rejected'
                ? 'Duplicate invoice'
                : null,
            state === 'Pending approval' ? null : '2026-12-01 10:00:00',
          ],
          db,
        );
        if (state === 'Pending approval')
          await run(
            'INSERT INTO approvals(invoice_id,user_id) VALUES (?,?)',
            [i.insertId, users.approver2],
            db,
          );
      }
      await audit(db, org, 'seed', 'invoice', i.insertId, 'seeded', { state });
    }
    console.log(
      `Seeded ${name}; logins: admin/clerk/approver/approver2${index ? '.juniper' : ''}@yopmail.com; password: HeronDemo!2026`,
    );
  }
});
await pool.end();
