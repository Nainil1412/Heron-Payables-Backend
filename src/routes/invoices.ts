import { Router, type Request } from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

import { rows, run, tx, json, audit, job } from '../infrastructure/database.js';
import { actorName, HttpError, requireRole, limit } from '../middleware/auth.js';
import { categories, money, parseTerms, overdue } from '../domain/invoice.js';
import { putObject, getObject, deleteObject } from '../infrastructure/object-storage.js';

import { org, invoice, changed, list, act } from '../services/invoices.service.js';
import { action } from '../validation/invoice.schemas.js';
export const invoiceRouter = Router();
const id = (req: Request) => z.coerce.number().int().positive().parse(req.params.id);
invoiceRouter.get('/', async (req, res) =>
  res.json(await list(req.actor, req.query, !!req.actor.key_id)),
);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 2, fieldSize: 1000 },
}).single('file');
invoiceRouter.post(
  '/',
  async (req, res, next) => {
    if (!req.actor.key_id && req.actor.role === 'Approver')
      throw new HttpError(403, 'Permission denied');
    if (!(await limit(`upload:${req.actor.org_id}`, 30, 60))) {
      res.set('Retry-After', '60');
      throw new HttpError(429, 'Upload limit reached. Try again shortly');
    }
    upload(req, res, next);
  },
  async (req, res) => {
    const f = req.file;
    if (
      !f ||
      f.mimetype !== 'application/pdf' ||
      !f.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))
    )
      throw new HttpError(400, 'Upload a PDF up to 10 MB');
    const external = z
      .string()
      .trim()
      .min(1)
      .max(190)
      .optional()
      .parse(req.body.external_reference);
    const key = `${req.actor.org_id}/invoices/${randomUUID()}.pdf`;
    await putObject(key, f.buffer, 'application/pdf');
    try {
      const result = await tx(async (db) => {
        const r = await run(
          'INSERT INTO invoices(org_id,uploaded_by,external_reference,document_key) VALUES (?,?,?,?)',
          [req.actor.org_id, req.actor.id || null, external ?? null, key],
          db,
        );
        await audit(db, req.actor.org_id, actorName(req.actor), 'invoice', r.insertId, 'uploaded');
        await job(db, req.actor.org_id, 'extract', { invoice_id: r.insertId });
        return r.insertId;
      });
      res.status(201).json({ id: result });
    } catch (e) {
      await deleteObject(key).catch(() => {});
      throw e;
    }
  },
);
invoiceRouter.get('/:id', async (req, res) => {
  const i = await invoice(req.actor, id(req));
  const o = await org(req.actor);
  const approvals = await rows(
    'SELECT a.*,u.name,u.role FROM approvals a JOIN users u ON u.id=a.user_id WHERE a.invoice_id=?',
    [i.id],
  );
  const history = await rows(
    "SELECT * FROM audit WHERE org_id=? AND entity_type='invoice' AND entity_id=? ORDER BY id DESC LIMIT 200",
    [req.actor.org_id, i.id],
  );
  res.json({
    ...i,
    overdue: overdue(i.due_date, i.state, o.timezone),
    confidence: json(i.confidence),
    rule_snapshot: json(i.rule_snapshot),
    approvals,
    history,
  });
});
invoiceRouter.get('/:id/history', async (req, res) => {
  const i = await invoice(req.actor, id(req));
  const before = z.coerce.number().int().positive().parse(req.query.before);
  res.json(
    await rows(
      "SELECT * FROM audit WHERE org_id=? AND entity_type='invoice' AND entity_id=? AND id<? ORDER BY id DESC LIMIT 100",
      [req.actor.org_id, i.id, before],
    ),
  );
});
invoiceRouter.get('/:id/document', async (req, res) => {
  const i = await invoice(req.actor, id(req));
  const o = await getObject(i.document_key).catch((error: unknown) => {
    const storageError = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (storageError?.name === 'NoSuchKey' || storageError?.$metadata?.httpStatusCode === 404)
      throw new HttpError(404, 'The original PDF is unavailable. Contact your administrator.');
    throw error;
  });
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="invoice-${i.id}.pdf"`,
    'Cache-Control': 'private, no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none';",
  });
  const body = o.Body as NodeJS.ReadableStream;
  body.once('error', () => res.destroy());
  res.once('close', () => {
    if ('destroy' in body && typeof body.destroy === 'function') body.destroy();
  });
  body.pipe(res);
});
const edit = z.object({
  version: z.number().int().positive(),
  supplier_id: z.number().int().positive().nullable(),
  invoice_number: z.string().trim().min(1).max(100),
  invoice_date: z.iso.date(),
  terms: z.string().max(60).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  subtotal: z.string(),
  tax: z.string(),
  total: z.string(),
  category: z.enum(categories),
});
invoiceRouter.patch('/:id', requireRole('Clerk', 'Admin'), async (req, res) => {
  const b = edit.parse(req.body);
  if (b.terms) parseTerms(b.terms);
  const amounts: [number, number, number] = [money(b.subtotal), money(b.tax), money(b.total)];
  if (amounts[0] + amounts[1] !== amounts[2])
    throw new HttpError(400, 'Subtotal plus tax must equal total');
  await tx(async (db) => {
    const i = await invoice(req.actor, id(req), db, true);
    if (i.version !== b.version)
      throw new HttpError(409, 'This invoice changed. Reload before saving.');
    if (!['Received', 'On hold'].includes(i.state))
      throw new HttpError(409, 'Only received or held invoices can be edited');
    if (i.processing !== 'complete') throw new HttpError(409, 'Wait for processing to complete');
    let supplier = null;
    if (b.supplier_id) {
      [supplier] = await rows(
        'SELECT id,name FROM suppliers WHERE org_id=? AND id=?',
        [req.actor.org_id, b.supplier_id],
        db,
      );
      if (!supplier) throw new HttpError(400, 'Supplier not found');
    }
    await run(
      'UPDATE invoices SET supplier_id=?,supplier_name=?,invoice_number=?,invoice_date=?,terms=?,currency=?,subtotal=?,tax=?,total=?,category=?,version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE id=?',
      [
        b.supplier_id,
        supplier?.name ?? i.supplier_name,
        b.invoice_number,
        b.invoice_date,
        b.terms,
        b.currency,
        ...amounts,
        b.category,
        i.id,
      ],
      db,
    );
    await audit(db, req.actor.org_id, actorName(req.actor), 'invoice', i.id, 'corrected', {
      before: {
        supplier_id: i.supplier_id,
        invoice_number: i.invoice_number,
        invoice_date: i.invoice_date,
        terms: i.terms,
        currency: i.currency,
        subtotal: i.subtotal,
        tax: i.tax,
        total: i.total,
        category: i.category,
      },
      after: b,
    });
    await changed(db, req.actor, i, 'invoice.updated');
  });
  res.json({ ok: true });
});
invoiceRouter.post('/:id/actions', async (req, res) => {
  const b = action.parse(req.body);
  if (req.actor.key_id && b.action !== 'pay')
    throw new HttpError(403, 'API keys can only record payment');
  res.json(await act(req.actor, id(req), b));
});
export const paySchema = z.object({
  payment_reference: z.string().trim().min(1).max(190),
  version: z.number().int().positive(),
});
