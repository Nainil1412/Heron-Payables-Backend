import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DateTime } from 'luxon';
import { rows, run, tx, json, audit, job, type DB } from '../infrastructure/database.js';
import { actorName, HttpError, type Actor, limit } from '../middleware/auth.js';
import {
  states,
  dueDate,
  converted,
  decide,
  payable,
  overdue,
  type Rule,
} from '../domain/invoice.js';

import { cursorEncode, cursorDecode, hash } from '../security/cryptography.js';
import { action } from '../validation/invoice.schemas.js';
export async function org(a: Actor, db?: DB) {
  return (await rows('SELECT * FROM organisations WHERE id=?', [a.org_id], db))[0];
}
export async function invoice(a: Actor, id: number, db?: DB, lock = false) {
  const [i] = await rows(
    'SELECT * FROM invoices WHERE org_id=? AND id=?' + (lock ? ' FOR UPDATE' : ''),
    [a.org_id, id],
    db,
  );
  if (!i) throw new HttpError(404, 'Invoice not found');
  if (
    !a.key_id &&
    a.role === 'Approver' &&
    !(
      await rows(
        "SELECT 1 FROM approvals WHERE invoice_id=? AND user_id=? UNION ALL SELECT 1 FROM audit WHERE org_id=? AND entity_type='invoice' AND entity_id=? AND actor=? AND action IN ('approve','hold','reject') LIMIT 1",
        [id, a.id, a.org_id, id, actorName(a)],
        db,
      )
    ).length
  )
    throw new HttpError(404, 'Invoice not found');
  return i;
}
export function filterInvoices(a: Actor, q: Record<string, any>) {
  let sql = 'i.org_id=?';
  const args: any[] = [a.org_id];
  if (!a.key_id && a.role === 'Approver') {
    sql +=
      " AND (EXISTS (SELECT 1 FROM approvals av WHERE av.invoice_id=i.id AND av.user_id=?) OR EXISTS (SELECT 1 FROM audit ah WHERE ah.org_id=i.org_id AND ah.entity_type='invoice' AND ah.entity_id=i.id AND ah.actor=? AND ah.action IN ('approve','hold','reject')))";
    args.push(a.id, actorName(a));
  }
  if (q.state) {
    if (!states.includes(q.state)) throw new HttpError(400, 'Invalid state');
    sql += ' AND i.state=?';
    args.push(q.state);
  }
  for (const [key, col] of [
    ['supplier', 'supplier_id'],
    ['approver', 'user_id'],
  ] as const) {
    if (q[key]) {
      const n = z.coerce.number().int().positive().parse(q[key]);
      sql +=
        key === 'approver'
          ? ' AND EXISTS (SELECT 1 FROM approvals af WHERE af.invoice_id=i.id AND af.user_id=?)'
          : ` AND i.${col}=?`;
      args.push(n);
    }
  }
  for (const [key, op] of [
    ['from', '>='],
    ['to', '<='],
  ] as const) {
    if (q[key]) {
      const d = z.iso.date().parse(q[key]);
      sql += ` AND i.invoice_date${op}?`;
      args.push(d);
    }
  }
  if (q.since) {
    sql += ' AND i.updated_at>=?';
    args.push(
      DateTime.fromISO(z.iso.datetime({ offset: true }).parse(q.since))
        .toUTC()
        .toSQL({ includeOffset: false }),
    );
  }
  if (q.search) {
    sql += ' AND (i.invoice_number LIKE ? OR i.supplier_name LIKE ?)';
    const s =
      '%' +
      String(q.search)
        .slice(0, 100)
        .replace(/[\\%_]/g, '\\$&') +
      '%';
    args.push(s, s);
  }
  return { sql, args };
}
export async function changed(db: DB, a: Actor, i: any, event = 'invoice.status_changed') {
  await job(db, a.org_id, 'event', {
    invoice_id: i.id,
    state: i.state,
    event,
    event_id: randomUUID(),
  });
}
export async function list(a: Actor, q: Record<string, any>, publicApi = false) {
  const f = filterInvoices(a, q);
  const limit = z.coerce.number().int().min(1).max(100).default(25).parse(q.limit);
  const sort = publicApi
    ? 'id'
    : ['id', 'invoice_date', 'total', 'due_date', 'updated_at'].includes(q.sort)
      ? q.sort
      : 'id';
  const direction = q.direction === 'asc' ? 'ASC' : 'DESC';
  const sortExpr = `i.${sort}`;
  const binding = hash(
    JSON.stringify({
      org: a.org_id,
      actor: a.id,
      filters: { ...q, cursor: undefined, limit: undefined },
    }),
  );
  if (q.cursor) {
    let c;
    try {
      c = cursorDecode(String(q.cursor));
    } catch {
      throw new HttpError(400, 'Invalid cursor');
    }
    if (c.binding !== binding) throw new HttpError(400, 'Cursor does not match this query');
    const op = direction === 'ASC' ? '>' : '<';
    if (c.value === null) {
      f.sql += ` AND ((${sortExpr} IS NULL AND i.id ${op} ?)${direction === 'ASC' ? ` OR ${sortExpr} IS NOT NULL` : ''})`;
      f.args.push(c.id);
    } else {
      f.sql += ` AND (${sortExpr} ${op} ? OR (${sortExpr}=? AND i.id ${op} ?)${direction === 'DESC' ? ` OR ${sortExpr} IS NULL` : ''})`;
      f.args.push(c.value, c.value, c.id);
    }
  }
  const result = await rows(
    `SELECT i.id,i.invoice_number,i.supplier_name,i.supplier_id,i.invoice_date,i.currency,i.total,i.base_total,i.category,i.state,i.processing,i.priority,i.due_date,i.scheduled_date,i.version,i.updated_at,i.received_at FROM invoices i WHERE ${f.sql} ORDER BY ${sortExpr} ${direction},i.id ${direction} LIMIT ?`,
    [...f.args, limit + 1],
  );
  const more = result.length > limit;
  const items = result.slice(0, limit);
  const last = items.at(-1);
  const o = await org(a);
  return {
    items: items.map((i) => ({ ...i, overdue: overdue(i.due_date, i.state, o.timezone) })),
    next_cursor:
      more && last ? cursorEncode({ binding, id: last.id, value: last[sort] ?? null }) : null,
  };
}
export async function act(a: Actor, invoiceId: number, b: z.infer<typeof action>) {
  return tx(async (db) => {
    const i = await invoice(a, invoiceId, db, true);
    if (i.version !== b.version)
      throw new HttpError(409, 'This invoice changed. Reload before continuing.');
    const before = i.state;
    const o = await org(a, db);
    const clerk = !a.key_id && ['Clerk', 'Admin'].includes(a.role);
    const admin = !a.key_id && a.role === 'Admin';
    if (b.action === 'submit') {
      if (!clerk) throw new HttpError(403, 'Permission denied');
      if (!['Received', 'On hold'].includes(i.state))
        throw new HttpError(409, 'Invoice cannot be submitted');
      if (
        i.processing !== 'complete' ||
        !i.supplier_id ||
        !i.invoice_number ||
        !i.invoice_date ||
        !i.currency ||
        i.total === null ||
        i.total <= 0
      )
        throw new HttpError(
          400,
          'Complete the invoice fields and link a supplier before submitting',
        );
      const terms = i.terms || o.default_terms;
      const due = dueDate(i.invoice_date, terms);
      let rate = '1';
      if (i.currency !== o.base_currency) {
        const [r] = await rows(
          'SELECT rate FROM exchange_rates WHERE org_id=? AND currency=? AND rate_date<=? ORDER BY rate_date DESC LIMIT 1',
          [a.org_id, i.currency, i.invoice_date],
          db,
        );
        if (!r)
          throw new HttpError(400, `No ${i.currency} exchange rate on or before ${i.invoice_date}`);
        rate = String(r.rate);
      }
      const base = converted(i.total, rate);
      const rr = await rows(
        'SELECT * FROM approval_rules WHERE org_id=? AND enabled=1 ORDER BY position,id',
        [a.org_id],
        db,
      );
      const rules: Rule[] = rr.map((r) => ({
        ...json(r.definition),
        id: r.id,
        name: r.name,
        enabled: !!r.enabled,
      }));
      const rule = decide(rules, {
        amount: base / 100,
        currency: i.currency,
        category: i.category,
        supplier: i.supplier_id,
      });
      let eligible: any[] = [];
      if (rule.outcome === 'approve') {
        let sql =
          "SELECT id,email FROM users WHERE org_id=? AND active=1 AND id<>? AND role IN ('Approver','Admin')";
        const args: any[] = [a.org_id, a.id];
        if (rule.group === 'approvers') sql += " AND role='Approver'";
        if (rule.group === 'admins') sql += " AND role='Admin'";
        if (rule.group === 'named') {
          if (!rule.users.length) throw new HttpError(400, 'Rule has no eligible users');
          sql += ' AND id IN (' + rule.users.map(() => '?').join(',') + ')';
          args.push(...rule.users);
        }
        eligible = await rows(sql, args, db);
        if (eligible.length < rule.count)
          throw new HttpError(
            400,
            `Rule requires ${rule.count} different approvers; only ${eligible.length} eligible after excluding you`,
          );
      }
      await run('DELETE FROM approvals WHERE invoice_id=?', [i.id], db);
      for (const u of eligible) {
        await run('INSERT INTO approvals(invoice_id,user_id) VALUES (?,?)', [i.id, u.id], db);
        await job(db, a.org_id, 'email', {
          to: u.email,
          subject: `Approval requested: ${i.invoice_number}`,
          text: `Invoice ${i.invoice_number} requires your approval.`,
        });
      }
      i.state = rule.outcome === 'reject' ? 'Rejected' : 'Pending approval';
      await run(
        'UPDATE invoices SET submitted_by=?,terms=?,base_total=?,exchange_rate=?,due_date=?,rule_id=?,rule_snapshot=?,required_approvals=?,priority=? WHERE id=?',
        [
          a.id,
          terms,
          base,
          rate,
          due,
          rule.id || null,
          JSON.stringify(rule),
          rule.count,
          rule.priority,
          i.id,
        ],
        db,
      );
      if (i.state === 'Rejected') {
        await job(db, a.org_id, 'email', {
          to: a.email,
          subject: 'Invoice rejected',
          text: rule.reason || 'Automatically rejected',
        });
      }
    } else if (['approve', 'reject', 'hold'].includes(b.action)) {
      if (a.key_id || i.state !== 'Pending approval')
        throw new HttpError(409, 'Invoice is not awaiting approval');
      if (i.submitted_by === a.id)
        throw new HttpError(403, 'You cannot approve your own submission');
      const [assignment] = await rows(
        'SELECT * FROM approvals WHERE invoice_id=? AND user_id=?',
        [i.id, a.id],
        db,
      );
      if (!assignment || assignment.decision)
        throw new HttpError(403, 'No pending approval assigned to you');
      if (b.action !== 'approve' && !b.comment) throw new HttpError(400, 'A reason is required');
      await run(
        'UPDATE approvals SET decision=?,comment=?,decided_at=UTC_TIMESTAMP(3) WHERE invoice_id=? AND user_id=?',
        [b.action, b.comment ?? null, i.id, a.id],
        db,
      );
      if (b.action === 'approve') {
        const [n] = await rows(
          "SELECT COUNT(*) n FROM approvals WHERE invoice_id=? AND decision='approve'",
          [i.id],
          db,
        );
        if (n.n >= i.required_approvals) i.state = 'Approved';
      } else {
        i.state = b.action === 'hold' ? 'On hold' : 'Rejected';
        const [u] = await rows('SELECT email FROM users WHERE id=?', [i.submitted_by], db);
        if (u)
          await job(db, a.org_id, 'email', {
            to: u.email,
            subject: `Invoice ${i.state.toLowerCase()}`,
            text: b.comment,
          });
      }
    } else if (b.action === 'schedule') {
      if (!admin) throw new HttpError(403, 'Only an Admin can schedule payment');
      if (!['Approved', 'Scheduled'].includes(i.state))
        throw new HttpError(409, 'Invoice must be approved');
      if (!b.date) throw new HttpError(400, 'Payment date required');
      if (b.date < DateTime.now().setZone(o.timezone).toISODate()!)
        throw new HttpError(400, 'Payment date cannot be in the past');
      const amount = payable(i.total, i.invoice_date, i.terms, b.date);
      await run(
        'UPDATE invoices SET scheduled_date=?,pay_amount=? WHERE id=?',
        [b.date, amount, i.id],
        db,
      );
      i.state = 'Scheduled';
    } else if (b.action === 'pay') {
      if (!admin && !(a.key_id && a.scope === 'write'))
        throw new HttpError(403, 'Only an Admin or write API key can record payment');
      if (i.state !== 'Scheduled') throw new HttpError(409, 'Only scheduled invoices can be paid');
      if (!b.reference) throw new HttpError(400, 'Payment reference required');
      await run(
        'UPDATE invoices SET payment_reference=?,paid_at=UTC_TIMESTAMP(3) WHERE id=?',
        [b.reference, i.id],
        db,
      );
      i.state = 'Paid';
    } else if (b.action === 'reassign') {
      if (!admin) throw new HttpError(403, 'Only an Admin can reassign approvals');
      if (i.state !== 'Pending approval' || !b.users)
        throw new HttpError(400, 'Pending invoice and users required');
      const selected = [...new Set(b.users)];
      const decided = await rows(
        "SELECT user_id FROM approvals WHERE invoice_id=? AND decision='approve'",
        [i.id],
        db,
      );
      const remaining = i.required_approvals - decided.length;
      if (
        selected.length < remaining ||
        selected.includes(i.submitted_by) ||
        selected.some((u) => decided.some((d) => d.user_id === u))
      )
        throw new HttpError(
          400,
          'Select enough different users, excluding the submitter and completed approvers',
        );
      const eligible = await rows(
        "SELECT id,email FROM users WHERE org_id=? AND active=1 AND role IN ('Approver','Admin') AND id IN (" +
          selected.map(() => '?').join(',') +
          ')',
        [a.org_id, ...selected],
        db,
      );
      if (eligible.length !== selected.length) throw new HttpError(400, 'Invalid approvers');
      await run('DELETE FROM approvals WHERE invoice_id=? AND decision IS NULL', [i.id], db);
      for (const u of eligible) {
        await run('INSERT INTO approvals(invoice_id,user_id) VALUES (?,?)', [i.id, u.id], db);
        await job(db, a.org_id, 'email', {
          to: u.email,
          subject: 'Invoice reassigned to you',
          text: `Invoice ${i.invoice_number} requires your approval.`,
        });
      }
    }
    await run(
      'UPDATE invoices SET state=?,version=version+1,updated_at=UTC_TIMESTAMP(3) WHERE id=?',
      [i.state, i.id],
      db,
    );
    await audit(db, a.org_id, actorName(a), 'invoice', i.id, b.action, {
      from: before,
      to: i.state,
      comment: b.comment,
      date: b.date,
      reference: b.reference,
      users: b.users,
    });
    await changed(
      db,
      a,
      i,
      i.state === 'Approved'
        ? 'invoice.approved'
        : i.state === 'Paid'
          ? 'invoice.paid'
          : 'invoice.status_changed',
    );
    if (i.state !== before && ['Approved', 'Paid'].includes(i.state)) await changed(db, a, i);
    return { ok: true, state: i.state };
  });
}
