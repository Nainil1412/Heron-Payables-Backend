// Explicitly mocked account transitions isolate navigation from shared demo accounts.
import { test, expect, type Page } from '@playwright/test';
async function fixture(page: Page) {
  let account: any = null;
  await page.addInitScript(() => {
    (window as any).EventSource = class extends EventTarget { close() {} };
  });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let body: any = [];
    if (path === '/api/auth/login') {
      const email = request.postDataJSON().email as string;
      const role = email.startsWith('admin') ? 'Admin' : email.startsWith('clerk') ? 'Clerk' : 'Approver';
      account = { id: role === 'Admin' ? 1 : role === 'Clerk' ? 2 : 3, org_id: 1, role, name: role + ' Test', email, timezone: 'UTC' };
      body = { ok: true };
    } else if (path === '/api/auth/logout') { account = null; body = { ok: true }; }
    else if (path === '/api/me') {
      if (!account) { await route.fulfill({ status: 401, json: { error: 'Sign in required' } }); return; }
      body = account;
    } else if (path === '/api/manage/organisation') body = { id: 1, name: 'Northstar Studio', base_currency: 'GBP', timezone: 'UTC' };
    else if (path === '/api/invoices' || path === '/api/manage/audit') body = { items: [], next_cursor: null };
    else if (path === '/api/manage/reports') body = { summary: [] };
    await route.fulfill({ json: body });
  });
  await page.goto('/');
}
async function signIn(page: Page, role: string) {
  await page.getByLabel('Email address').fill(role + '@northstar.test');
  await page.getByLabel('Password', { exact: true }).fill('HeronDemo!2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
}
async function navigate(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
}
async function signOut(page: Page) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
}
test('fresh account logins reset the previous privileged page to dashboard', async ({ page }) => {
  await fixture(page);
  await signIn(page, 'admin');
  await navigate(page, 'Audit history');
  await expect(page.getByRole('heading', { name: 'Audit history', exact: true })).toBeVisible();
  await signOut(page);
  await signIn(page, 'clerk');
  await navigate(page, 'Suppliers');
  await signOut(page);
  await signIn(page, 'approver');
  await expect(page.getByText('Permission denied', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation').getByRole('button', { name: 'Audit history', exact: true })).toHaveCount(0);
});
test('authenticated refresh preserves the selected page', async ({ page }) => {
  await fixture(page);
  await signIn(page, 'clerk');
  await navigate(page, 'Invoices');
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toHaveCount(0);
});
