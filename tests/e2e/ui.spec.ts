// These browser tests explicitly mock HTTP responses to check UI behaviour
// independently of infrastructure. payables.spec.ts exercises the real stack.
import { test, expect } from '@playwright/test';
const org = {
  id: 1,
  name: 'Northstar Studio',
  timezone: 'Europe/London',
  base_currency: 'GBP',
  default_terms: 'Net 30',
};
const users = [
  {
    id: 1,
    name: 'Alex Morgan',
    role: 'Admin',
    email: 'admin@yopmail.com',
    timezone: 'Europe/London',
    active: 1,
  },
  {
    id: 2,
    name: 'Jamie Chen',
    role: 'Clerk',
    email: 'clerk@yopmail.com',
    timezone: 'UTC',
    active: 1,
  },
];
const invoice = {
  id: 42,
  invoice_number: 'KL-3307',
  supplier_name: 'Kingsway Legal LLP',
  supplier_id: 1,
  invoice_date: '2026-11-22',
  currency: 'GBP',
  total: 336000,
  subtotal: 280000,
  tax: 56000,
  base_total: 336000,
  category: 'Professional services',
  state: 'Received',
  processing: 'complete',
  priority: 'Normal',
  due_date: '2026-12-22',
  scheduled_date: null,
  version: 2,
  updated_at: '2026-12-15 10:00:00',
  received_at: '2026-12-15 10:00:00',
  overdue: false,
  terms: 'Net 30',
  confidence: { invoice_number: 0.92, total: 0.92 },
  approvals: [],
  history: [],
  required_approvals: 1,
};
test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const u = new URL(route.request().url()),
      p = u.pathname;
    if (p.endsWith('/document')) { await route.fulfill({ path: 'samples/sample-1.pdf', contentType: 'application/pdf' }); return; }
    let body: any = {};
    if (p === '/api/events') {
      await route.fulfill({
        contentType: 'text/event-stream',
        body: 'event: connected\ndata: {}\n\n',
      });
      return;
    }
    if (p === '/api/me') body = users[0];
    else if (p === '/api/manage/organisation') body = org;
    else if (p === '/api/invoices')
      body = {
        items: [
          invoice,
          {
            ...invoice,
            id: 43,
            invoice_number: 'PG-1180',
            supplier_name: 'Pixel & Grid Inc.',
            state: 'Pending approval',
            category: 'Software',
            total: 129600,
            currency: 'USD',
          },
          {
            ...invoice,
            id: 44,
            invoice_number: 'SE-44012',
            supplier_name: 'Sunfield Energy GmbH',
            state: 'Scheduled',
            category: 'Utilities',
            total: 136850,
            currency: 'EUR',
          },
        ],
        next_cursor: null,
      };
    else if (p === '/api/invoices/42') body = invoice;
    else if (p === '/api/manage/users') body = users;
    else if (p === '/api/manage/suppliers')
      body = [{ id: 1, name: 'Kingsway Legal LLP', version: 1 }];
    else if (p === '/api/manage/reports')
      body = {
        currency: 'GBP',
        summary: [
          { state: 'Pending approval', count: 8, amount: 2440000 },
          { state: 'Approved', count: 12, amount: 1895000 },
          { state: 'Scheduled', count: 6, amount: 824000 },
          { state: 'Paid', count: 24, amount: 9400000 },
        ],
        aged: [],
        spend: [],
        average_days: 12.4,
        paid_count: 24,
      };
    else if (p === '/api/manage/rules') body = [];
    else if (p.endsWith('/document')) {
      await route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' });
      return;
    } else body = [];
    await route.fulfill({ json: body });
  });
});
test('dashboard renders clearly without horizontal page overflow', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
  await expect(page.getByText('£18,950.00')).toBeVisible();
  await expect(page.getByRole('button', { name: 'KL-3307' })).toBeVisible();
  expect(await page.locator('body').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({
    path: `test-results/dashboard-${info.project.name}.png`,
    fullPage: true,
  });
});
test('invoice correction form preserves precision and required fields', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'KL-3307' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice summary' })).toBeVisible();
  await expect(page.getByText('£3,360.00', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await expect(page.getByLabel('Subtotal', { exact: true })).toHaveValue('2800.00');
  await expect(page.getByLabel('Total', { exact: true })).toHaveValue('3360.00');
  await expect(page.getByRole('combobox', { name: 'Supplier', exact: true })).toContainText('Kingsway Legal LLP');
  let saves = 0;
  page.on('request', request => { if (request.method() === 'PATCH' && new URL(request.url()).pathname === '/api/invoices/42') saves++; });
  const supplier = page.getByRole('combobox', { name: 'Supplier', exact: true });
  await supplier.click();
  await page.getByRole('option', { name: 'Link a supplier', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(supplier).toHaveAccessibleDescription(/Supplier is required\./);
  await expect(supplier).toHaveAttribute('aria-invalid', 'true');
  await expect(supplier).toBeFocused();
  expect(saves).toBe(0);
  await supplier.click();
  await page.getByRole('option', { name: 'Kingsway Legal LLP', exact: true }).click();
  await expect(supplier).not.toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice summary' })).toBeVisible();
});

test('custom inline validation replaces native browser popups', async ({ page }) => {
  await page.route('**/api/me', (r) =>
    r.fulfill({ status: 401, json: { error: 'Sign in required' } }),
  );
  let requests = 0;
  await page.route('**/api/auth/login', (r) => {
    requests++;
    return r.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  await page.getByLabel('Email address').fill('invalid-email');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Email address')).toHaveAccessibleDescription('Enter a valid email address.');
  await expect(page.getByLabel('Password', { exact: true })).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.field-error')).toHaveCount(1);
  await expect(page.locator('form')).toHaveAttribute('novalidate', '');
  await page.getByLabel('Email address').fill('admin@yopmail.com');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAccessibleDescription('Password is required.');
  await expect(page.getByLabel('Email address')).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('.field-error')).toHaveCount(1);
  expect(requests).toBe(0);
});

test('clear invoice filters resets every filter and restores default sorting', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('button', { name: 'Invoices', exact: true }).click();
  const select = async (name: string, option: string) => {
    await page.getByRole('combobox', { name, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  await page.getByRole('textbox', { name: 'Search invoices' }).fill('Kingsway');
  await select('Filter by state', 'Paid');
  await select('Filter by supplier', 'Kingsway Legal LLP');
  await select('Filter by approver', 'Alex Morgan');
  await select('Sort invoices', 'Amount');
  await select('Sort direction', 'Ascending');
  await page.getByLabel('From date').fill('2026-01-01');
  await page.getByLabel('To date').fill('2026-12-31');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Search invoices' })).toHaveValue('');
  await expect(page.getByLabel('From date')).toHaveValue('');
  await expect(page.getByLabel('To date')).toHaveValue('');
  for (const [name, text] of [['Filter by state', 'All statuses'], ['Filter by supplier', 'All suppliers'], ['Filter by approver', 'All approvers'], ['Sort invoices', 'Newest added'], ['Sort direction', 'Descending']])
    await expect(page.getByRole('combobox', { name, exact: true })).toContainText(text);
  await expect(page.getByRole('button', { name: 'Clear filters', exact: true })).toBeDisabled();
});

test('filter changes retain the visible invoice list while results refresh', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
  const navigation = page.getByRole('button', { name: 'Open navigation' });
  if (await navigation.isVisible()) await navigation.click();
  await page.getByRole('navigation').getByRole('button', { name: 'Invoices', exact: true }).click();
  await expect(page.getByRole('button', { name: 'KL-3307', exact: true })).toBeVisible();
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requestStarted = new Promise<void>(resolve => { started = resolve; });
  await page.route('**/api/invoices?**', async route => {
    if (new URL(route.request().url()).searchParams.get('search') !== 'Kingsway') return route.fallback();
    started();
    await gate;
    await route.fulfill({ json: { items: [invoice], next_cursor: null } });
  });
  try {
    await page.getByRole('textbox', { name: 'Search invoices' }).fill('Kingsway');
    await requestStarted;
    await expect(page.getByText('Updating invoices…', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'KL-3307', exact: true })).toBeVisible();
    await expect(page.getByText('Loading invoices…', { exact: true })).toHaveCount(0);
  } finally { release(); }
  await expect(page.getByText('Updating invoices…', { exact: true })).toHaveCount(0);
});
