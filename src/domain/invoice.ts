import { DateTime } from 'luxon';
export class DomainError extends Error {}
export type State =
  'Received' | 'Pending approval' | 'On hold' | 'Rejected' | 'Approved' | 'Scheduled' | 'Paid';
export const categories = [
  'Software',
  'Utilities',
  'Professional services',
  'Office supplies',
  'Travel',
  'Other',
] as const;
export const states: State[] = [
  'Received',
  'Pending approval',
  'On hold',
  'Rejected',
  'Approved',
  'Scheduled',
  'Paid',
];
export type Terms = { net: number; discount: number; days: number };
export function parseTerms(input: string): Terms {
  const m = input.trim().match(/^(?:(\d+(?:\.\d{1,2})?)\/(\d+)\s+)?Net\s+(\d+)$/i);
  if (!m) throw new DomainError('Use Net 30 or 2/10 Net 30');
  const t = { net: Number(m[3]), discount: Number(m[1] || 0), days: Number(m[2] || 0) };
  if (t.net > 3650 || t.discount >= 100 || t.days > t.net)
    throw new DomainError('Invalid payment terms');
  return t;
}
export function dateValid(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && DateTime.fromISO(s).isValid;
}
export function dueDate(date: string, terms: string) {
  if (!dateValid(date)) throw new DomainError('Invalid invoice date');
  let d = DateTime.fromISO(date, { zone: 'UTC' }).plus({ days: parseTerms(terms).net });
  if (d.weekday === 6) d = d.plus({ days: 2 });
  if (d.weekday === 7) d = d.plus({ days: 1 });
  return d.toISODate()!;
}
// All money is represented as integer minor units. Rates use fixed point, never binary float arithmetic.
export function money(value: string | number): number {
  const s = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new DomainError('Amount must have at most two decimals');
  const [a, b = ''] = s.split('.');
  const n = BigInt(a!) * 100n + BigInt(b.padEnd(2, '0'));
  if (n > 99999999999999n) throw new DomainError('Amount too large');
  return Number(n);
}
export function converted(cents: number, rate: string): number {
  if (!/^\d+(\.\d{1,8})?$/.test(rate) || Number(rate) <= 0)
    throw new DomainError('Invalid exchange rate');
  const [a, b = ''] = rate.split('.');
  const r = BigInt(a!) * 100000000n + BigInt(b.padEnd(8, '0'));
  const n = (BigInt(cents) * r + 50000000n) / 100000000n;
  if (n > 99999999999999n) throw new DomainError('Converted amount too large');
  return Number(n);
}
export function payable(cents: number, date: string, terms: string, scheduled: string) {
  const t = parseTerms(terms);
  if (!dateValid(scheduled)) throw new DomainError('Invalid payment date');
  const deadline = DateTime.fromISO(date, { zone: 'UTC' }).plus({ days: t.days }).toISODate()!;
  return scheduled <= deadline
    ? Number((BigInt(cents) * BigInt(10000 - Math.round(t.discount * 100)) + 5000n) / 10000n)
    : cents;
}
export function overdue(
  due: string | null,
  state: string,
  zone: string,
  now: DateTime = DateTime.now(),
) {
  return !!due && !['Paid', 'Rejected'].includes(state) && now.setZone(zone).toISODate()! > due;
}
export type Condition = {
  field: 'amount' | 'currency' | 'category' | 'supplier';
  op: 'equals' | 'not_equals' | 'greater_than' | 'less_than' | 'in';
  value: string | number | (string | number)[];
};
export type Rule = {
  id: number;
  name: string;
  enabled: boolean;
  logic: 'AND' | 'OR';
  conditions: Condition[];
  outcome: 'approve' | 'reject';
  count: number;
  group: 'approvers' | 'admins' | 'named';
  users: number[];
  priority: 'Low' | 'Normal' | 'High' | 'Urgent';
  reason?: string;
};
export function matchRule(r: Rule, invoice: Record<string, unknown>) {
  const results = r.conditions.map((c) => {
    const a = invoice[c.field],
      v = c.value;
    switch (c.op) {
      case 'equals':
        return String(a) === String(v);
      case 'not_equals':
        return String(a) !== String(v);
      case 'greater_than':
        return Number(a) > Number(v);
      case 'less_than':
        return Number(a) < Number(v);
      case 'in':
        return Array.isArray(v) && v.some((x) => String(x) === String(a));
    }
  });
  return r.enabled && (r.logic === 'AND' ? results.every(Boolean) : results.some(Boolean));
}
export function decide(rules: Rule[], invoice: Record<string, unknown>): Rule {
  return (
    rules.find((r) => matchRule(r, invoice)) ?? {
      id: 0,
      name: 'Default: one approver',
      enabled: true,
      logic: 'AND',
      conditions: [],
      outcome: 'approve',
      count: 1,
      group: 'approvers',
      users: [],
      priority: 'Normal',
    }
  );
}
export const transitions: Record<State, State[]> = {
  Received: ['Pending approval', 'Rejected'],
  'Pending approval': ['Approved', 'On hold', 'Rejected'],
  'On hold': ['Pending approval', 'Rejected'],
  Rejected: [],
  Approved: ['Scheduled'],
  Scheduled: ['Scheduled', 'Paid'],
  Paid: [],
};
export function assertTransition(from: State, to: State) {
  if (!transitions[from]?.includes(to)) throw new DomainError(`Cannot move ${from} to ${to}`);
}
export type Extraction = {
  values: Record<string, string | null>;
  confidence: Record<string, number>;
};
export function extract(text: string): Extraction {
  const lines = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const values: Record<string, string | null> = {};
  const confidence: Record<string, number> = {};
  const find = (key: string, re: RegExp, transform = (s: string) => s.trim()) => {
    const m = text.match(re);
    values[key] = m?.[1] ? transform(m[1]) : null;
    confidence[key] = values[key] === null ? 0 : 0.92;
  };
  values.supplier_name = lines.find((l) => !/^invoice\b/i.test(l)) ?? null;
  confidence.supplier_name = 0.65;
  find(
    'invoice_number',
    /^[ \t]*(?:invoice[ \t]*(?:number\b|no\b\.?|#)|inv\.?[ \t]*no\b\.?)[ \t]*[:#]?[ \t]*([^\n\r]+)/im,
  );
  find('invoice_date', /(?:invoice date|date of issue|date)\s*:\s*([^\n\r]+)/i, (s) => {
    const v = s.trim();
    for (const f of ['yyyy-MM-dd', 'd MMM yyyy', 'dd MMM yyyy', 'd MMMM yyyy', 'dd/MM/yyyy']) {
      const d = DateTime.fromFormat(v, f, { locale: 'en', zone: 'UTC' });
      if (d.isValid) return d.toISODate()!;
    }
    return '';
  });
  find('terms', /(?:payment terms|terms)\s*:\s*((?:\d+(?:\.\d+)?\/\d+\s+)?Net\s+\d+)/i);
  const amount = '(?:[A-Z]{3}\\s*)?[£€$]?\\s*([\\d,]+\\.\\d{2})';
  for (const [k, label] of [
    ['subtotal', 'subtotal'],
    ['tax', '(?:tax|VAT)(?:\\s*\\([^\\n]*?\\))?'],
    ['total', '(?:total due|amount payable|grand total|total)'],
  ] as const)
    find(k, new RegExp('^\\s*' + label + '\\s*:?\\s*' + amount + '\\s*$', 'im'), (s) =>
      s.replaceAll(',', ''),
    );
  const cur = text.match(/\b(GBP|EUR|USD|INR|CAD|AUD|CHF|JPY)\b/);
  values.currency =
    cur?.[1] ??
    (text.includes('£') ? 'GBP' : text.includes('€') ? 'EUR' : text.includes('$') ? 'USD' : null);
  confidence.currency = cur ? 0.98 : values.currency === 'USD' ? 0.5 : values.currency ? 0.9 : 0;
  values.category = /licen[cs]e|software|seats|subscription/i.test(text)
    ? 'Software'
    : /electricity|energy|water|gas/i.test(text)
      ? 'Utilities'
      : /legal|consult|contract review/i.test(text)
        ? 'Professional services'
        : /paper|stationery|office supplies/i.test(text)
          ? 'Office supplies'
          : /flight|hotel|travel/i.test(text)
            ? 'Travel'
            : 'Other';
  confidence.category = values.category === 'Other' ? 0.3 : 0.75;
  if (values.invoice_date === '') {
    values.invoice_date = null;
    confidence.invoice_date = 0;
  }
  return { values, confidence };
}
export function safeCSV(s: unknown) {
  const v = String(s ?? '');
  return /^\s*[=+\-@]|^[\t\r\n]/u.test(v) ? "'" + v : v;
}
export function validIBAN(raw: string) {
  const s = raw.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const x = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const c of x) r = (r * 10 + Number(c)) % 97;
  return r === 1;
}
