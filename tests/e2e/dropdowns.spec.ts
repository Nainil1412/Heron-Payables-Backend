import { test, expect, type Page } from '@playwright/test';
const origin = process.env.TEST_ORIGIN || 'http://localhost:8088';
async function navigate(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open navigation' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
  await expect(page.locator('.breadcrumb strong')).toHaveText(name);
}
async function inspect(page: Page) {
  await expect(page.locator('select:visible')).toHaveCount(0);
  const dialog = page.getByRole('dialog');
  const controls = (await dialog.count()) ? dialog.getByRole('combobox') : page.getByRole('combobox');
  const count = await controls.count();
  for (let index = 0; index < count; index++) {
    const control = controls.nth(index);
    if (await control.isDisabled()) continue;
    await control.click();
    const menu = page.getByRole('listbox');
    await expect(menu).toBeVisible();
    expect(await menu.getByRole('option').count()).toBeGreaterThan(0);
    const rect = await menu.boundingBox();
    const viewport = page.viewportSize()!;
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(viewport.width + 1);
    await control.press('ArrowDown');
    await expect(control).toHaveAttribute('aria-activedescendant', /option-/);
    await control.press('Escape');
    await expect(menu).toHaveCount(0);
  }
}
for (const role of ['admin', 'clerk', 'approver']) {
  test(`${role} uses custom dropdowns on every accessible page`, async ({ page }) => {
    const response = await page.request.post('/api/auth/login', {
      headers: { Origin: origin, 'X-Requested-With': 'Heron' },
      data: { email: `${role}@northstar.test`, password: 'HeronDemo!2026' },
    });
    expect(response.ok()).toBeTruthy();
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
    const pages = role === 'admin' ? ['Invoices', 'Suppliers', 'Approval rules', 'Reports', 'Exports', 'API keys', 'Webhooks', 'Audit history', 'Settings'] : role === 'clerk' ? ['Invoices', 'Suppliers', 'Exports'] : ['Invoices', 'Exports'];
    for (const name of pages) {
      await navigate(page, name);
      await inspect(page);
      const create = name === 'Approval rules' ? 'Create rule' : name === 'API keys' ? 'Create API key' : name === 'Settings' ? 'Add user' : null;
      if (create) {
        await page.getByRole('button', { name: create, exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await inspect(page);
        await page.getByRole('dialog').getByRole('button', { name: 'Close dialog' }).click();
      }
    }
  });
}
