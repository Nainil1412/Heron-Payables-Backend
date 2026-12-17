import { describe, it, expect } from 'vitest';
import { readFile } from 'node:fs/promises';
import { PDFParse } from 'pdf-parse';
import { extract, dueDate, payable } from '../src/domain/invoice.js';
async function parse(name: string) {
  const parser = new PDFParse({
    data: await readFile(new URL('./fixtures/' + name, import.meta.url)),
  });
  try {
    return extract((await parser.getText()).text);
  } finally {
    await parser.destroy();
  }
}
describe('additional real text-PDF layouts', () => {
  it('reads alternate labels, an English date and an original EUR total', async () => {
    const r = await parse('alternate-labels.pdf');
    expect(r.values).toMatchObject({
      supplier_name: 'Northwind Energy Ltd',
      invoice_number: 'NW-2101',
      invoice_date: '2026-10-05',
      terms: '2/10 Net 30',
      currency: 'EUR',
      subtotal: '1150.00',
      tax: '218.50',
      total: '1368.50',
      category: 'Utilities',
    });
  });
  it('keeps unavailable values null with zero confidence instead of inventing them', async () => {
    const r = await parse('missing-values.pdf');
    expect(r.values).toMatchObject({
      invoice_number: 'PT-9001',
      currency: 'GBP',
      total: '10.00',
      terms: null,
      subtotal: null,
      tax: null,
    });
    expect(r.confidence.terms).toBe(0);
    expect(r.confidence.subtotal).toBe(0);
    expect(r.confidence.tax).toBe(0);
  });
  it('carries extracted terms into weekend and discount calculations', async () => {
    const r = await parse('discount-weekend.pdf');
    expect(r.values.terms).toBe('2/1 Net 8');
    expect(dueDate(r.values.invoice_date!, r.values.terms!)).toBe('2026-11-30');
    expect(payable(10000, r.values.invoice_date!, r.values.terms!, '2026-11-21')).toBe(9800);
    expect(payable(10000, r.values.invoice_date!, r.values.terms!, '2026-11-23')).toBe(10000);
  });
  it('rejects corrupt documents at the PDF parser boundary', async () => {
    const parser = new PDFParse({ data: Buffer.from('%PDF-1.4 broken document') });
    try {
      await expect(parser.getText()).rejects.toThrow();
    } finally {
      await parser.destroy();
    }
  });
});
