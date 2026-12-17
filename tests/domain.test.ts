import { describe, it, expect } from 'vitest';
import { DateTime } from 'luxon';
import {
  parseTerms,
  dueDate,
  money,
  converted,
  payable,
  overdue,
  decide,
  matchRule,
  extract,
  assertTransition,
  safeCSV,
  validIBAN,
  states,
  type Rule,
} from '../src/domain/invoice.js';
const rule = (p: Partial<Rule> = {}): Rule => ({
  id: 1,
  name: 'High value',
  enabled: true,
  logic: 'AND',
  conditions: [{ field: 'amount', op: 'greater_than', value: 100 }],
  outcome: 'approve',
  count: 2,
  group: 'approvers',
  users: [],
  priority: 'High',
  ...p,
});
describe('payment terms', () => {
  it.each([
    ['Net 30', { net: 30, discount: 0, days: 0 }],
    ['2/10 Net 30', { net: 30, discount: 2, days: 10 }],
    ['1.25/7 net 14', { net: 14, discount: 1.25, days: 7 }],
    ['Net 0', { net: 0, discount: 0, days: 0 }],
  ])('parses %s', (s, t) => expect(parseTerms(s)).toEqual(t));
  it.each([
    'Tomorrow',
    'Net -1',
    '100/10 Net 30',
    '2/31 Net 30',
    'Net 9999',
    '2/10',
    '2.123/10 Net 30',
  ])('rejects invalid %s', (s) => expect(() => parseTerms(s)).toThrow());
  it.each([
    ['2026-10-05', 'Net 30', '2026-11-04'],
    ['2026-11-27', 'Net 1', '2026-11-30'],
    ['2026-11-28', 'Net 1', '2026-11-30'],
    ['2026-12-31', 'Net 1', '2027-01-01'],
    ['2028-02-28', 'Net 1', '2028-02-29'],
  ])('calculates due date %s', (d, t, want) => expect(dueDate(d, t)).toBe(want));
  it('rejects impossible date', () => expect(() => dueDate('2026-02-30', 'Net 30')).toThrow());
  it('includes discount deadline', () =>
    expect(payable(1200000, '2026-10-05', '2/10 Net 30', '2026-10-15')).toBe(1176000));
  it('excludes date after deadline', () =>
    expect(payable(1200000, '2026-10-05', '2/10 Net 30', '2026-10-16')).toBe(1200000));
  it('does not move discount deadline for weekend', () =>
    expect(payable(10000, '2026-11-20', '2/1 Net 30', '2026-11-23')).toBe(10000));
  it('rounds payment half-up to cent', () =>
    expect(payable(125, '2026-01-01', '2/10 Net 30', '2026-01-02')).toBe(123));
});
describe('precise money', () => {
  it.each([
    ['0', 0],
    ['0.01', 1],
    ['12.3', 1230],
    ['999999999999.99', 99999999999999],
  ])('converts %s', (v, w) => expect(money(v)).toBe(w));
  it.each(['-1', '1.001', '1e8', 'NaN', '1,000', '1000000000000'])('rejects %s', (s) =>
    expect(() => money(s)).toThrow(),
  );
  it('uses exact fixed point FX', () => expect(converted(12345, '0.86000000')).toBe(10617));
  it('rounds fractional cents half up', () => expect(converted(1, '0.5')).toBe(1));
  it.each(['0', '-1', '1.123456789', 'NaN'])('rejects FX %s', (r) =>
    expect(() => converted(100, r)).toThrow(),
  );
  it('rejects FX overflow', () => expect(() => converted(99999999999999, '2')).toThrow());
});
describe('organisation-local overdue dates', () => {
  const now = DateTime.fromISO('2026-12-15T20:00:00Z');
  it('is overdue in Kolkata after local midnight', () =>
    expect(overdue('2026-12-15', 'Approved', 'Asia/Kolkata', now)).toBe(true));
  it('is not overdue in London on due date', () =>
    expect(overdue('2026-12-15', 'Approved', 'Europe/London', now)).toBe(false));
  it.each(['Paid', 'Rejected'])('ignores final state %s', (s) =>
    expect(overdue('2020-01-01', s, 'UTC', now)).toBe(false),
  );
  it('ignores absent due date', () => expect(overdue(null, 'Received', 'UTC', now)).toBe(false));
});
describe('ordered approval rules', () => {
  it('uses the first matching rule', () =>
    expect(decide([rule(), rule({ id: 2 })], { amount: 200 }).id).toBe(1));
  it('skips disabled rules', () =>
    expect(decide([rule({ enabled: false })], { amount: 200 }).id).toBe(0));
  it('defaults to one normal approver', () =>
    expect(decide([], { amount: 200 })).toMatchObject({
      count: 1,
      group: 'approvers',
      priority: 'Normal',
    }));
  it('requires all AND conditions', () =>
    expect(
      matchRule(
        rule({
          conditions: [
            { field: 'amount', op: 'greater_than', value: 100 },
            { field: 'currency', op: 'equals', value: 'GBP' },
          ],
        }),
        { amount: 200, currency: 'USD' },
      ),
    ).toBe(false));
  it('accepts any OR condition', () =>
    expect(
      matchRule(
        rule({
          logic: 'OR',
          conditions: [
            { field: 'amount', op: 'greater_than', value: 100 },
            { field: 'currency', op: 'equals', value: 'GBP' },
          ],
        }),
        { amount: 1, currency: 'GBP' },
      ),
    ).toBe(true));
  it.each([
    ['equals', 100, 100, true],
    ['not_equals', 100, 99, true],
    ['greater_than', 100, 100, false],
    ['less_than', 100, 99, true],
    ['in', [100, 200], 200, true],
    ['in', [100, 200], 300, false],
  ] as const)('handles %s', (op, value, amount, result) =>
    expect(
      matchRule(
        rule({
          conditions: [
            { field: 'amount', op, value: Array.isArray(value) ? [...value] : (value as number) },
          ],
        }),
        { amount },
      ),
    ).toBe(result),
  );
  it('returns automatic rejection reason', () =>
    expect(
      decide([rule({ outcome: 'reject', reason: 'Not allowed' })], { amount: 200 }),
    ).toMatchObject({ outcome: 'reject', reason: 'Not allowed' }));
});
describe('local extraction', () => {
  it('extracts standard layout', () => {
    const r = extract(
      'INVOICE\nBrightwave Software Ltd\nInvoice number: BW-10442\nInvoice date: 2026-10-05\nPayment terms: 2/10 Net 30\nAnnual licence 25 seats 9,000.00\nSubtotal 10,000.00\nVAT (20%) 2,000.00\nTotal due GBP 12,000.00',
    );
    expect(r.values).toMatchObject({
      supplier_name: 'Brightwave Software Ltd',
      invoice_number: 'BW-10442',
      invoice_date: '2026-10-05',
      terms: '2/10 Net 30',
      subtotal: '10000.00',
      tax: '2000.00',
      total: '12000.00',
      currency: 'GBP',
      category: 'Software',
    });
  });
  it('supports alternate labels and euro', () =>
    expect(
      extract(
        'Sunfield Energy GmbH\nInv. no. SE-44012\nDate of issue: 26 Nov 2026\nTerms: 2/10 Net 30\nElectricity\nTax (19%) €218.50\nAmount payable €1,368.50',
      ).values,
    ).toMatchObject({
      invoice_number: 'SE-44012',
      invoice_date: '2026-11-26',
      total: '1368.50',
      category: 'Utilities',
      currency: 'EUR',
      subtotal: null,
    }));
  it('does not invent missing fields', () => {
    const r = extract('ACME\nInvoice number: A-1');
    expect(r.values.total).toBeNull();
    expect(r.confidence.total).toBe(0);
  });
  it('marks ambiguous dollar currency with low confidence', () =>
    expect(extract('ACME\nTotal due $10.00').confidence.currency).toBe(0.5));
  it('all confidence values are bounded', () => {
    for (const v of Object.values(extract('ACME').confidence)) expect(v).toBeGreaterThanOrEqual(0);
  });
});
describe('state machine', () => {
  it.each([
    ['Received', 'Pending approval'],
    ['Pending approval', 'Approved'],
    ['Pending approval', 'On hold'],
    ['On hold', 'Pending approval'],
    ['Approved', 'Scheduled'],
    ['Scheduled', 'Paid'],
  ] as const)('allows %s → %s', (a, b) => expect(() => assertTransition(a, b)).not.toThrow());
  it.each(['Paid', 'Rejected'] as const)('makes %s final', (s) => {
    for (const t of states) expect(() => assertTransition(s, t)).toThrow();
  });
  it('refuses direct payment before approval', () =>
    expect(() => assertTransition('Received', 'Paid')).toThrow());
});
describe('safe data', () => {
  it.each([
    '=HYPERLINK("https://evil")',
    '+123',
    '-123',
    '@SUM(A1)',
    '\tformula',
    '\rformula',
    '\nformula',
    '  =SUM(A1)',
    '\uFEFF=SUM(A1)',
  ])('escapes spreadsheet formula %s', (s) => expect(safeCSV(s)).toBe("'" + s));
  it('preserves ordinary CSV values', () => expect(safeCSV('ACME, Ltd')).toBe('ACME, Ltd'));
  it.each(['GB82 WEST 1234 5698 7654 32', 'DE89370400440532013000'])('validates IBAN %s', (s) =>
    expect(validIBAN(s)).toBe(true),
  );
  it.each(['GB00WEST12345698765432', '123', 'GB82WEST1234569876543!'])(
    'rejects invalid IBAN %s',
    (s) => expect(validIBAN(s)).toBe(false),
  );
});
