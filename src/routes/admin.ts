import { Router } from 'express';
import { z } from 'zod';
import { DateTime } from 'luxon';
import { rows, run, tx, audit, job, json } from '../infrastructure/database.js';
import { requireRole, actorName, HttpError, limit } from '../middleware/auth.js';
import {
  encrypt,
  decrypt,
  token,
  hash,
  passwordHash,
  webhookTarget,
} from '../security/cryptography.js';
import { parseTerms, validIBAN, categories } from '../domain/invoice.js';
import { org, filterInvoices } from '../services/invoices.service.js';
import { getObject } from '../infrastructure/object-storage.js';
export const management = Router();
const pid = z.coerce.number().int().positive();
const timezone = z.string().refine((v) => DateTime.now().setZone(v).isValid, 'Invalid timezone');
management.get('/organisation', async (req, res) => res.json(await org(req.actor)));
management.get('/users', async (req, res) =>
  res.json(
    await rows(
      'SELECT id,name,email,role,timezone,active FROM users WHERE org_id=? ORDER BY name',
      [req.actor.org_id],
    ),
  ),
);
management.get('/suppliers', requireRole('Clerk', 'Admin'), async (req, res) =>
  res.json(
    await rows('SELECT id,name,version FROM suppliers WHERE org_id=? ORDER BY name', [
      req.actor.org_id,
    ]),
  ),
);
const supplierSchema = z.object({
  name: z.string().trim().min(1).max(160),
  iban: z.string().max(40).refine(validIBAN, 'Invalid IBAN'),
  version: z.number().int().positive().optional(),
});
management.post('/suppliers', requireRole('Clerk', 'Admin'), async (req, res) => {
  const b = supplierSchema.parse(req.body);
  const id = await tx(async (db) => {
    const r = await run(
      'INSERT INTO suppliers(org_id,name,bank) VALUES (?,?,?)',
      [req.actor.org_id, b.name, encrypt(b.iban.replace(/\s/g, '').toUpperCase())],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'supplier', r.insertId, 'created', {
      name: b.name,
      bank_changed: true,
    });
    const admins = await rows(
      "SELECT email FROM users WHERE org_id=? AND active=1 AND role='Admin'",
      [req.actor.org_id],
      db,
    );
    for (const u of admins)
      await job(db, req.actor.org_id, 'email', {
        to: u.email,
        subject: 'Supplier bank details added',
        text: `Bank details were added for ${b.name}.`,
      });
    return r.insertId;
  });
  res.status(201).json({ id });
});
management.patch('/suppliers/:id', requireRole('Clerk', 'Admin'), async (req, res) => {
  const b = supplierSchema.parse(req.body);
  await tx(async (db) => {
    const [s] = await rows(
      'SELECT id,name,version FROM suppliers WHERE org_id=? AND id=? FOR UPDATE',
      [req.actor.org_id, pid.parse(req.params.id)],
      db,
    );
    if (!s) throw new HttpError(404, 'Supplier not found');
    if (s.version !== b.version)
      throw new HttpError(409, 'Supplier changed. Reload before saving.');
    await run(
      'UPDATE suppliers SET name=?,bank=?,version=version+1 WHERE id=?',
      [b.name, encrypt(b.iban.replace(/\s/g, '').toUpperCase()), s.id],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'supplier', s.id, 'updated', {
      before: { name: s.name },
      after: { name: b.name },
      bank_changed: true,
    });
    for (const u of await rows(
      "SELECT email FROM users WHERE org_id=? AND active=1 AND role='Admin'",
      [req.actor.org_id],
      db,
    ))
      await job(db, req.actor.org_id, 'email', {
        to: u.email,
        subject: 'Supplier bank account changed',
        text: `The bank account for ${b.name} was changed. Verify it before paying.`,
      });
  });
  res.json({ ok: true });
});
management.get('/suppliers/:id/bank', requireRole('Admin'), async (req, res) => {
  const invoiceId = pid.parse(req.query.invoice_id);
  const [s] = await rows(
    "SELECT s.bank FROM suppliers s JOIN invoices i ON i.supplier_id=s.id AND i.org_id=s.org_id WHERE s.org_id=? AND s.id=? AND i.id=? AND i.state IN ('Approved','Scheduled')",
    [req.actor.org_id, pid.parse(req.params.id), invoiceId],
  );
  if (!s) throw new HttpError(404, 'Bank details are available when paying an approved invoice');
  await audit(
    undefined,
    req.actor.org_id,
    actorName(req.actor),
    'supplier',
    Number(req.params.id),
    'bank_viewed',
    { invoice_id: invoiceId },
  );
  res.json({ iban: decrypt(s.bank) });
});
management.get('/exports', async (req, res) =>
  res.json(
    await rows(
      'SELECT id,status,created_at FROM exports WHERE org_id=? AND user_id=? ORDER BY id DESC LIMIT 30',
      [req.actor.org_id, req.actor.id],
    ),
  ),
);
management.post('/exports', async (req, res) => {
  if (!(await limit(`export:${req.actor.id}`, 5, 60)))
    throw new HttpError(429, 'Export limit reached. Try again shortly');
  const filters = z
    .object({
      state: z.string().optional(),
      supplier: z.string().optional(),
      approver: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      search: z.string().max(100).optional(),
    })
    .parse(req.body);
  filterInvoices(req.actor, filters);
  const id = await tx(async (db) => {
    const r = await run(
      'INSERT INTO exports(org_id,user_id,filters) VALUES (?,?,?)',
      [req.actor.org_id, req.actor.id, JSON.stringify(filters)],
      db,
    );
    await job(db, req.actor.org_id, 'export', { export_id: r.insertId, actor: req.actor });
    return r.insertId;
  });
  res.status(202).json({ id });
});
management.get('/exports/:id/download', async (req, res) => {
  const [e] = await rows(
    "SELECT object_key FROM exports WHERE id=? AND org_id=? AND user_id=? AND status='ready'",
    [pid.parse(req.params.id), req.actor.org_id, req.actor.id],
  );
  if (!e) throw new HttpError(404, 'Export is not ready');
  const o = await getObject(e.object_key);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="invoices.csv"',
  });
  (o.Body as any).pipe(res);
});
management.use(requireRole('Admin'));
management.patch('/organisation', async (req, res) => {
  const b = z
    .object({
      timezone,
      base_currency: z.string().regex(/^[A-Z]{3}$/),
      default_terms: z.string().max(60),
    })
    .parse(req.body);
  parseTerms(b.default_terms);
  await tx(async (db) => {
    const previous = await org(req.actor, db);
    if (
      previous.base_currency !== b.base_currency &&
      (
        await rows(
          'SELECT 1 FROM invoices WHERE org_id=? AND base_total IS NOT NULL LIMIT 1',
          [req.actor.org_id],
          db,
        )
      ).length
    )
      throw new HttpError(409, 'Base currency cannot change after invoices have been submitted');
    await run(
      'UPDATE organisations SET timezone=?,base_currency=?,default_terms=? WHERE id=?',
      [b.timezone, b.base_currency, b.default_terms, req.actor.org_id],
      db,
    );
    await audit(
      db,
      req.actor.org_id,
      actorName(req.actor),
      'organisation',
      req.actor.org_id,
      'updated',
      { before: previous, after: b },
    );
  });
  res.json({ ok: true });
});
management.post('/users', async (req, res) => {
  const b = z
    .object({
      name: z.string().trim().min(1).max(120),
      email: z.email().max(190).toLowerCase(),
      role: z.enum(['Clerk', 'Approver', 'Admin']),
      timezone,
      password: z.string().min(12).max(128),
    })
    .parse(req.body);
  const r = await run(
    'INSERT INTO users(org_id,name,email,password,role,timezone) VALUES (?,?,?,?,?,?)',
    [req.actor.org_id, b.name, b.email, passwordHash(b.password), b.role, b.timezone],
  );
  await audit(undefined, req.actor.org_id, actorName(req.actor), 'user', r.insertId, 'created', {
    name: b.name,
    email: b.email,
    role: b.role,
  });
  res.status(201).json({ id: r.insertId });
});
management.patch('/users/:id', async (req, res) => {
  const target = pid.parse(req.params.id);
  const b = z
    .object({
      name: z.string().trim().min(1).max(120),
      role: z.enum(['Clerk', 'Approver', 'Admin']),
      timezone,
      active: z.boolean(),
      password: z.string().min(12).max(128).optional(),
    })
    .parse(req.body);
  await tx(async (db) => {
    const admins = await rows(
      "SELECT id FROM users WHERE org_id=? AND role='Admin' AND active=1 FOR UPDATE",
      [req.actor.org_id],
      db,
    );
    const [u] = await rows(
      'SELECT id,name,role,timezone,active FROM users WHERE id=? AND org_id=? FOR UPDATE',
      [target, req.actor.org_id],
      db,
    );
    if (!u) throw new HttpError(404, 'User not found');
    if (u.role === 'Admin' && u.active && (b.role !== 'Admin' || !b.active) && admins.length <= 1)
      throw new HttpError(400, 'At least one active Admin must remain');
    if (target === req.actor.id && !b.active)
      throw new HttpError(400, 'You cannot disable your own account');
    await run(
      'UPDATE users SET name=?,role=?,timezone=?,active=?' +
        (b.password ? ',password=?' : '') +
        ' WHERE id=?',
      [
        b.name,
        b.role,
        b.timezone,
        b.active,
        ...(b.password ? [passwordHash(b.password)] : []),
        target,
      ],
      db,
    );
    if (b.password || u.role !== b.role || !b.active)
      await run('DELETE FROM sessions WHERE user_id=?', [target], db);
    await audit(db, req.actor.org_id, actorName(req.actor), 'user', target, 'updated', {
      before: u,
      after: {
        name: b.name,
        role: b.role,
        timezone: b.timezone,
        active: b.active,
        password_reset: !!b.password,
      },
    });
  });
  res.json({ ok: true });
});
management.get('/rates', async (req, res) =>
  res.json(
    await rows(
      'SELECT currency,rate_date,rate FROM exchange_rates WHERE org_id=? ORDER BY rate_date DESC,currency LIMIT 1000',
      [req.actor.org_id],
    ),
  ),
);
management.post('/rates', async (req, res) => {
  const b = z
    .object({
      currency: z.string().regex(/^[A-Z]{3}$/),
      rate_date: z.iso.date(),
      rate: z
        .string()
        .regex(/^\d+(\.\d{1,8})?$/)
        .refine((v) => Number(v) > 0 && Number(v) < 10000000000),
    })
    .parse(req.body);
  await tx(async (db) => {
    await run(
      'INSERT INTO exchange_rates(org_id,currency,rate_date,rate) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE rate=VALUES(rate)',
      [req.actor.org_id, b.currency, b.rate_date, b.rate],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'exchange_rate', 0, 'saved', b);
  });
  res.json({ ok: true });
});
const condition = z
  .object({
    field: z.enum(['amount', 'currency', 'category', 'supplier']),
    op: z.enum(['equals', 'not_equals', 'greater_than', 'less_than', 'in']),
    value: z.union([
      z.string().max(160),
      z.number().finite(),
      z
        .array(z.union([z.string().max(160), z.number().finite()]))
        .min(1)
        .max(100),
    ]),
  })
  .superRefine((c, ctx) => {
    if (c.op === 'in' && !Array.isArray(c.value))
      ctx.addIssue({ code: 'custom', message: 'is one of requires an array' });
    if (c.op !== 'in' && Array.isArray(c.value))
      ctx.addIssue({ code: 'custom', message: 'This operator requires one value' });
    if (['greater_than', 'less_than'].includes(c.op) && c.field !== 'amount')
      ctx.addIssue({
        code: 'custom',
        message: 'Ordering operators are supported for amounts only',
      });
    if (
      c.field === 'amount' &&
      (Array.isArray(c.value) ? c.value : [c.value]).some(
        (v) => !Number.isFinite(Number(v)) || Number(v) < 0,
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Amount must be non-negative' });
  });
const ruleSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    enabled: z.boolean(),
    logic: z.enum(['AND', 'OR']),
    conditions: z.array(condition).min(1).max(30),
    outcome: z.enum(['approve', 'reject']),
    count: z.number().int().min(1).max(3),
    group: z.enum(['approvers', 'admins', 'named']),
    users: z.array(z.number().int().positive()).max(100),
    priority: z.enum(['Low', 'Normal', 'High', 'Urgent']),
    reason: z.string().trim().max(1000).optional(),
    version: z.number().int().positive().optional(),
  })
  .superRefine((r, ctx) => {
    if (r.outcome === 'reject' && !r.reason)
      ctx.addIssue({ code: 'custom', message: 'Automatic rejection requires a reason' });
    if (r.outcome === 'approve' && r.group === 'named' && new Set(r.users).size < r.count)
      ctx.addIssue({ code: 'custom', message: 'Select enough named users' });
  });
management.get('/rules', async (req, res) =>
  res.json(
    (
      await rows('SELECT * FROM approval_rules WHERE org_id=? ORDER BY position,id', [
        req.actor.org_id,
      ])
    ).map((r) => ({
      ...json(r.definition),
      id: r.id,
      name: r.name,
      enabled: !!r.enabled,
      position: r.position,
      version: r.version,
    })),
  ),
);
management.post('/rules', async (req, res) => {
  const b = ruleSchema.parse(req.body);
  const id = await tx(async (db) => {
    if (b.group === 'named' && b.users.length) {
      const valid = await rows(
        "SELECT id FROM users WHERE org_id=? AND active=1 AND role IN ('Approver','Admin') AND id IN (" +
          b.users.map(() => '?').join(',') +
          ')',
        [req.actor.org_id, ...b.users],
        db,
      );
      if (valid.length !== new Set(b.users).size)
        throw new HttpError(400, 'Named users must be eligible users in this organisation');
    }
    const r = await run(
      'INSERT INTO approval_rules(org_id,name,enabled,definition,position) SELECT ?,?,?,?,COALESCE(MAX(position),0)+1 FROM approval_rules WHERE org_id=?',
      [req.actor.org_id, b.name, b.enabled, JSON.stringify(b), req.actor.org_id],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'rule', r.insertId, 'created', b);
    return r.insertId;
  });
  res.status(201).json({ id });
});
management.patch('/rules/:id', async (req, res) => {
  const b = ruleSchema.parse(req.body);
  await tx(async (db) => {
    const [r] = await rows(
      'SELECT * FROM approval_rules WHERE org_id=? AND id=? FOR UPDATE',
      [req.actor.org_id, pid.parse(req.params.id)],
      db,
    );
    if (!r) throw new HttpError(404, 'Rule not found');
    if (r.version !== b.version) throw new HttpError(409, 'Rule changed. Reload before saving.');
    if (b.group === 'named' && b.users.length) {
      const valid = await rows(
        "SELECT id FROM users WHERE org_id=? AND active=1 AND role IN ('Approver','Admin') AND id IN (" +
          b.users.map(() => '?').join(',') +
          ')',
        [req.actor.org_id, ...b.users],
        db,
      );
      if (valid.length !== new Set(b.users).size) throw new HttpError(400, 'Invalid named users');
    }
    await run(
      'UPDATE approval_rules SET name=?,enabled=?,definition=?,version=version+1 WHERE id=?',
      [b.name, b.enabled, JSON.stringify(b), r.id],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'rule', r.id, 'updated', {
      before: json(r.definition),
      after: b,
    });
  });
  res.json({ ok: true });
});
management.post('/rules/reorder', async (req, res) => {
  const ids = z.array(pid).max(1000).parse(req.body.ids);
  await tx(async (db) => {
    const actual = await rows(
      'SELECT id FROM approval_rules WHERE org_id=? FOR UPDATE',
      [req.actor.org_id],
      db,
    );
    if (new Set(ids).size !== actual.length || ids.some((n) => !actual.some((a) => a.id === n)))
      throw new HttpError(400, 'Provide all rule IDs once');
    for (const [position, id] of ids.entries())
      await run(
        'UPDATE approval_rules SET position=?,version=version+1 WHERE org_id=? AND id=?',
        [position, req.actor.org_id, id],
        db,
      );
    await audit(db, req.actor.org_id, actorName(req.actor), 'rule', 0, 'reordered', { ids });
  });
  res.json({ ok: true });
});
management.delete('/rules/:id', async (req, res) => {
  await tx(async (db) => {
    const [r] = await rows(
      'SELECT * FROM approval_rules WHERE org_id=? AND id=? FOR UPDATE',
      [req.actor.org_id, pid.parse(req.params.id)],
      db,
    );
    if (!r) throw new HttpError(404, 'Rule not found');
    await run('DELETE FROM approval_rules WHERE id=?', [r.id], db);
    await audit(
      db,
      req.actor.org_id,
      actorName(req.actor),
      'rule',
      r.id,
      'deleted',
      json(r.definition),
    );
  });
  res.json({ ok: true });
});
management.get('/keys', async (req, res) =>
  res.json(
    await rows(
      'SELECT id,name,prefix,scope,revoked,created_at FROM api_keys WHERE org_id=? ORDER BY id DESC',
      [req.actor.org_id],
    ),
  ),
);
management.post('/keys', async (req, res) => {
  const b = z
    .object({ name: z.string().trim().min(1).max(100), scope: z.enum(['read', 'write']) })
    .parse(req.body);
  const raw = 'hrn_' + token();
  const id = await tx(async (db) => {
    const r = await run(
      'INSERT INTO api_keys(org_id,name,hash,prefix,scope) VALUES (?,?,?,?,?)',
      [req.actor.org_id, b.name, hash(raw), raw.slice(0, 12), b.scope],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'api_key', r.insertId, 'created', b);
    return r.insertId;
  });
  res.status(201).json({ id, key: raw });
});
management.delete('/keys/:id', async (req, res) => {
  await tx(async (db) => {
    const r = await run(
      'UPDATE api_keys SET revoked=1 WHERE org_id=? AND id=?',
      [req.actor.org_id, pid.parse(req.params.id)],
      db,
    );
    if (!r.affectedRows) throw new HttpError(404, 'Key not found');
    await audit(
      db,
      req.actor.org_id,
      actorName(req.actor),
      'api_key',
      Number(req.params.id),
      'revoked',
    );
  });
  res.json({ ok: true });
});
const events = ['invoice.status_changed', 'invoice.approved', 'invoice.paid'] as const;
management.get('/webhooks', async (req, res) =>
  res.json(
    (
      await rows('SELECT id,url,events,enabled FROM webhooks WHERE org_id=?', [req.actor.org_id])
    ).map((h) => ({ ...h, events: json(h.events) })),
  ),
);
management.post('/webhooks', async (req, res) => {
  const b = z
    .object({ url: z.url().max(2000), events: z.array(z.enum(events)).min(1).max(3) })
    .parse(req.body);
  try {
    await webhookTarget(b.url);
  } catch (e: any) {
    throw new HttpError(400, e.message);
  }
  const secret = token();
  const id = await tx(async (db) => {
    const r = await run(
      'INSERT INTO webhooks(org_id,url,secret,events) VALUES (?,?,?,?)',
      [req.actor.org_id, b.url, encrypt(secret), JSON.stringify(b.events)],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'webhook', r.insertId, 'created', b);
    return r.insertId;
  });
  res.status(201).json({ id, secret });
});
management.delete('/webhooks/:id', async (req, res) => {
  const r = await run('UPDATE webhooks SET enabled=0 WHERE org_id=? AND id=?', [
    req.actor.org_id,
    pid.parse(req.params.id),
  ]);
  if (!r.affectedRows) throw new HttpError(404, 'Webhook not found');
  res.json({ ok: true });
});
management.get('/deliveries', async (req, res) =>
  res.json(
    await rows('SELECT * FROM webhook_deliveries WHERE org_id=? ORDER BY id DESC LIMIT 100', [
      req.actor.org_id,
    ]),
  ),
);
management.get('/failures', async (req, res) =>
  res.json(
    await rows(
      "SELECT id,kind,error,attempts,created_at FROM jobs WHERE org_id=? AND status='failed' ORDER BY id DESC LIMIT 100",
      [req.actor.org_id],
    ),
  ),
);
management.post('/failures/:id/retry', async (req, res) => {
  const r = await run(
    "UPDATE jobs SET status='pending',attempts=0,available_at=UTC_TIMESTAMP(3) WHERE org_id=? AND id=? AND status='failed'",
    [req.actor.org_id, pid.parse(req.params.id)],
  );
  if (!r.affectedRows) throw new HttpError(404, 'Failed job not found');
  res.json({ ok: true });
});
management.get('/audit', async (req, res) => {
  const args: any[] = [req.actor.org_id];
  let where = 'org_id=?';
  if (req.query.type) {
    where += ' AND entity_type=?';
    args.push(z.string().max(30).parse(req.query.type));
  }
  if (req.query.before) {
    where += ' AND id<?';
    args.push(pid.parse(req.query.before));
  }
  res.json(await rows(`SELECT * FROM audit WHERE ${where} ORDER BY id DESC LIMIT 200`, args));
});
management.get('/reports', async (req, res) => {
  const o = await org(req.actor);
  const today = DateTime.now().setZone(o.timezone).toISODate()!;
  const from = req.query.from ? z.iso.date().parse(req.query.from) : '1900-01-01';
  const to = req.query.to ? z.iso.date().parse(req.query.to) : '9999-12-31';
  const args = [req.actor.org_id, from, to];
  const aged = await rows(
    "SELECT CASE WHEN DATEDIFF(?,due_date)<=0 THEN 'Not yet due' WHEN DATEDIFF(?,due_date)<=30 THEN '1–30' WHEN DATEDIFF(?,due_date)<=60 THEN '31–60' WHEN DATEDIFF(?,due_date)<=90 THEN '61–90' ELSE 'Over 90' END bucket,SUM(base_total) amount,COUNT(*) count FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? AND state IN ('Approved','Scheduled') GROUP BY bucket",
    [today, today, today, today, ...args],
  );
  const spend = await rows(
    "SELECT DATE_FORMAT(invoice_date,'%Y-%m') month,category,SUM(base_total) amount FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? AND state IN ('Approved','Scheduled','Paid') GROUP BY month,category ORDER BY month DESC,category",
    args,
  );
  const [avg] = await rows(
    "SELECT AVG(TIMESTAMPDIFF(SECOND,received_at,paid_at)/86400) days,COUNT(*) count FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? AND state='Paid'",
    args,
  );
  const summary = await rows(
    'SELECT state,COUNT(*) count,SUM(base_total) amount FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? GROUP BY state',
    args,
  );
  res.json({
    currency: o.base_currency,
    aged,
    spend,
    average_days: avg.days,
    paid_count: avg.count,
    summary,
  });
});
