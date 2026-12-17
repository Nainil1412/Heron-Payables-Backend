import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
const origin = process.env.TEST_ORIGIN || 'http://localhost:8088';
const sessions = new Map<string, any[]>();
async function login(page: Page, role = 'admin', org = 'northstar') {
  const who = role + '@' + org;
  const cookies = sessions.get(who);
  if (cookies) await page.context().addCookies(cookies);
  await page.goto('/');
  await page.getByRole('heading', { name: /Welcome back|A little clarity/ }).waitFor();
  if (await page.getByRole('heading', { name: 'Welcome back' }).isVisible()) {
    await page.getByLabel('Email address').fill(`${role}${org === 'juniper' ? '.juniper' : ''}@yopmail.com`);
    await page.getByLabel('Password', { exact: true }).fill('HeronDemo!2026');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  }
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
  sessions.set(who, await page.context().cookies());
}
async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
async function navigate(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
}
async function request(page: Page, url: string, method = 'GET', data?: any) {
  return page.request.fetch('/api' + url, {
    method,
    headers: { Origin: origin, 'X-Requested-With': 'Heron' },
    ...(data ? { data } : {}),
  });
}
test('login, dashboard, navigation, responsive layout and logout', async ({ page }) => {
  await login(page);
  await expect(page.getByText('Recent invoices')).toBeVisible();
  await expect(page.locator('body')).toHaveJSProperty(
    'scrollWidth',
    await page.locator('body').evaluate((e) => e.clientWidth),
  );
  await navigate(page, 'Invoices');
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  await choose(page, 'Filter by state', 'Approved');
  await expect(page.locator('tbody tr').first()).toContainText('Approved');
  await navigate(page, 'Reports');
  await expect(page.getByRole('heading', { name: 'Aged payables' })).toBeVisible();
  await navigate(page, 'Settings');
  await expect(page.getByRole('heading', { name: 'People in your workspace' })).toBeVisible();
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
});
test('clerk cannot access admin operations or saved bank data', async ({ page }) => {
  await login(page, 'clerk');
  const suppliers = await (await request(page, '/manage/suppliers')).json();
  expect(suppliers[0].bank).toBeUndefined();
  expect(
    (await request(page, `/manage/suppliers/${suppliers[0].id}/bank?invoice_id=1`)).status(),
  ).toBe(403);
  expect((await request(page, '/manage/keys')).status()).toBe(403);
  expect((await request(page, '/manage/reports')).status()).toBe(403);
  expect(
    (
      await request(page, '/manage/users', 'POST', {
        name: 'Evil',
        email: 'evil@test.com',
        password: 'longpassword12',
        role: 'Admin',
        timezone: 'UTC',
      })
    ).status(),
  ).toBe(403);
});
test('upload, correct, submit, approve and record payment', async ({ page, browser }) => {
  await login(page, 'clerk');
  await page.getByRole('button', { name: 'Upload invoice' }).click();
  await page.getByLabel('Invoice PDF').setInputFiles(path.resolve('samples/sample-1.pdf'));
  await page.getByRole('button', { name: 'Upload and process' }).click();
  await expect(page.getByRole('heading', { name: 'KL-3307' })).toBeVisible({ timeout: 45000 });
  const pdfFrame = page.locator('.pdf-preview');
  await expect(pdfFrame).toBeVisible();
  await expect(pdfFrame.locator('canvas')).toBeVisible();
  await expect(pdfFrame.getByRole('status')).toHaveCount(0);
  await expect(pdfFrame.getByRole('alert')).toHaveCount(0);
  expect(await pdfFrame.locator('canvas').evaluate((canvas) => (canvas as HTMLCanvasElement).width)).toBeGreaterThan(100);
  const documentUrl = await page.getByRole('link', { name: 'Open PDF' }).getAttribute('href');
  const documentResponse = await page.request.get(documentUrl!);
  expect(documentResponse.status()).toBe(200);
  expect(documentResponse.headers()['content-type']).toContain('application/pdf');
  expect((await documentResponse.body()).subarray(0, 5).toString()).toBe('%PDF-');
  const policy = documentResponse.headers()['content-security-policy'];
  expect(policy).toContain("frame-ancestors 'self'");
  expect(policy).not.toContain("frame-ancestors 'none'");
  expect(policy).not.toMatch(/(?:^|;)\s*sandbox(?:;|$)/);
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await choose(page, 'Supplier', 'Kingsway Legal LLP');
  const number = 'E2E-' + Date.now();
  await page.getByLabel('Invoice number', { exact: true }).fill(number);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: number })).toBeVisible();
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(page.locator('.page-heading .badge')).toContainText('Pending approval');
  const detail = await (await request(page, '/invoices?search=' + number)).json();
  const id = detail.items[0].id;
  const ctx = await browser.newContext({
    baseURL: process.env.BASE_URL || 'http://localhost:8088',
  });
  const approver = await ctx.newPage();
  await login(approver, 'approver');
  let i = await (await request(approver, '/invoices/' + id)).json();
  expect(
    (
      await request(approver, `/invoices/${id}/actions`, 'POST', {
        version: i.version,
        action: 'approve',
      })
    ).ok(),
  ).toBeTruthy();
  await expect(page.locator('.page-heading .badge')).toContainText('Approved', { timeout: 15000 });
  await ctx.close();
  const adminContext = await browser.newContext({
    baseURL: process.env.BASE_URL || 'http://localhost:8088',
  });
  const admin = await adminContext.newPage();
  await login(admin);
  i = await (await request(admin, '/invoices/' + id)).json();
  expect(
    (
      await request(admin, `/invoices/${id}/actions`, 'POST', {
        version: i.version,
        action: 'schedule',
        date: new Date().toISOString().slice(0, 10),
      })
    ).ok(),
  ).toBeTruthy();
  i = await (await request(admin, '/invoices/' + id)).json();
  expect(
    (
      await request(admin, `/invoices/${id}/actions`, 'POST', {
        version: i.version,
        action: 'pay',
        reference: 'E2E-PAYMENT',
      })
    ).ok(),
  ).toBeTruthy();
  await expect(page.locator('.page-heading .badge')).toContainText('Paid');
  await adminContext.close();
});
test('supplier create, hidden bank details and change notification', async ({ page }) => {
  await login(page, 'clerk');
  await navigate(page, 'Suppliers');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  const name = 'E2E Supplier ' + Date.now();
  await page.getByLabel('Supplier name').fill(name);
  await page.getByLabel('Bank account (IBAN)').fill('GB82WEST12345698765432');
  await page.getByRole('button', { name: 'Save supplier' }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain('GB82WEST12345698765432');
  const mailbox = process.env.MAILPIT_URL || 'http://localhost:8025';
  const delivered = async (subject: string) => {
    const response = await page.request.get(mailbox + '/api/v1/messages');
    const inbox = await response.json();
    return inbox.messages.some(
      (m: any) =>
        m.Subject === subject &&
        m.Snippet.includes(name) &&
        m.To.some((to: any) => to.Address === 'admin@yopmail.com'),
    );
  };
  await expect.poll(() => delivered('Supplier bank details added')).toBe(true);
  await page
    .getByText(name, { exact: true })
    .locator('..')
    .locator('..')
    .getByRole('button', { name: 'Edit supplier' })
    .click();
  await page.getByLabel('Bank account (IBAN)').fill('DE89370400440532013000');
  await page.getByRole('button', { name: 'Save supplier' }).click();
  await expect.poll(() => delivered('Supplier bank account changed')).toBe(true);
  expect(await page.content()).not.toContain('DE89370400440532013000');
});
test('admin creates and reorders a configurable rule', async ({ page }) => {
  await login(page);
  await navigate(page, 'Approval rules');
  await page.getByRole('button', { name: 'Create rule' }).click();
  const name = 'E2E rule ' + Date.now();
  await page.getByLabel('Rule name').fill(name);
  await page.getByLabel('Condition 1 value', { exact: true }).fill('999999');
  await choose(page, 'Number of approvals', '2');
  await page.getByRole('button', { name: 'Save rule' }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: `Move ${name} up`, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await page
    .getByRole('heading', { name, exact: true })
    .locator('..')
    .locator('..')
    .locator('..')
    .getByRole('button', { name: 'Disable', exact: true })
    .click();
  await expect(page.getByRole('heading', { name, exact: true }).locator('..')).toContainText(
    'Disabled',
  );
});
test('CSV export is generated asynchronously and downloadable', async ({ page }) => {
  await login(page);
  await navigate(page, 'Invoices');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText('Export queued.', { exact: false })).toBeVisible();
  await navigate(page, 'Exports');
  const link = page.getByRole('link', { name: 'Download CSV' }).first();
  await expect(link).toBeVisible({ timeout: 45000 });
  const response = await page.request.get((await link.getAttribute('href'))!);
  expect(response.ok()).toBeTruthy();
  expect(await response.text()).toContain('invoice_number');
});
test('API key scopes, revocation and tenant isolation', async ({ page }) => {
  await login(page);
  let response = await request(page, '/manage/keys', 'POST', {
    name: 'E2E read key',
    scope: 'read',
  });
  const { key, id } = await response.json();
  const headers = { Authorization: 'Bearer ' + key };
  response = await page.request.get('/api/v1/invoices', { headers });
  expect(response.ok()).toBeTruthy();
  const invoices = await response.json();
  expect(invoices.items.length).toBeGreaterThan(0);
  response = await page.request.post('/api/v1/invoices', { headers });
  expect(response.status()).toBe(403);
  await request(page, '/manage/keys/' + id, 'DELETE');
  expect((await page.request.get('/api/v1/invoices', { headers })).status()).toBe(401);
  const northstarId = invoices.items[0].id;
  await request(page, '/auth/logout', 'POST');
  await login(page, 'admin', 'juniper');
  expect((await request(page, '/invoices/' + northstarId)).status()).toBe(404);
});
test('CSRF and dangerous webhook URLs are rejected', async ({ page }) => {
  await login(page);
  expect(
    (
      await page.request.post('/api/manage/keys', { data: { name: 'forged', scope: 'write' } })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request(page, '/manage/webhooks', 'POST', {
        url: 'https://169.254.169.254',
        events: ['invoice.paid'],
      })
    ).status(),
  ).toBe(400);
});

 test('custom dropdown supports keyboard and dismisses without native menus', async ({ page }) => {
  await login(page);
  await navigate(page, 'Invoices');
  const control = page.getByRole('combobox', { name: 'Filter by state', exact: true });
  await control.focus();
  await control.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await control.press('End');
  await control.press('Enter');
  await expect(control).toHaveAttribute('aria-expanded', 'false');
  await control.click();
  await control.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await control.click();
  await page.getByRole('heading', { name: 'Invoices', exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(page.locator('select:visible')).toHaveCount(0);
});
