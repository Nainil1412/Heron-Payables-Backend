// Explicitly mocked HTTP/EventSource scenarios. These isolate connection races,
// accessibility and role UI; payables.spec.ts covers the real Docker application.
import { test, expect, type Page } from '@playwright/test';
async function setup(page: Page, role = 'Clerk') {
  const me = {
    id: 2,
    name: 'Jamie Chen',
    role,
    email: 'clerk@yopmail.com',
    timezone: 'UTC',
    active: 1,
  };
  const invoice: any = {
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
    version: 1,
    terms: 'Net 30',
    confidence: {
      supplier_name: 0,
      invoice_number: 0.92,
      invoice_date: 0.93,
      terms: 0,
      currency: 0.5,
      subtotal: 0,
      tax: 0,
      total: 0.9,
      category: 0,
    },
    approvals: [],
    history: [],
    required_approvals: 1,
  };
  const state = {
    me,
    invoice,
    listReads: 0,
    detailReads: 0,
    emitOnSave: false,
    timezoneWrites: 0,
    peerChangeDuringSaveRefresh: false,
  };
  await page.addInitScript(() => {
    const w = window as any;
    w.testSources = [];
    w.EventSource = class extends EventTarget {
      url: string;
      closed = false;
      constructor(url: string) {
        super();
        this.url = url;
        w.testSources.push(this);
      }
      close() {
        this.closed = true;
      }
    };
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path.endsWith('/document')) { await route.fulfill({ path: 'samples/sample-1.pdf', contentType: 'application/pdf' }); return; }
    let body: any = [];
    if (path === '/api/me') {
      if (request.method() === 'PATCH') {
        state.me.timezone = request.postDataJSON().timezone;
        state.timezoneWrites++;
        body = { ok: true };
      } else body = state.me;
    } else if (path === '/api/manage/organisation')
      body = {
        id: 1,
        name: 'Northstar Studio',
        timezone: 'Europe/London',
        base_currency: 'GBP',
        default_terms: 'Net 30',
      };
    else if (path === '/api/invoices') {
      state.listReads++;
      body = { items: [state.invoice], next_cursor: null };
    } else if (path === '/api/invoices/42') {
      if (request.method() === 'PATCH') {
        const payload = request.postDataJSON();
        Object.assign(state.invoice, {
          ...payload,
          subtotal: Math.round(Number(payload.subtotal) * 100),
          tax: Math.round(Number(payload.tax) * 100),
          total: Math.round(Number(payload.total) * 100),
          version: state.invoice.version + 1,
        });
        if (state.emitOnSave) await emit(page, 'change', { invoice_id: 42 }, true);
        body = { ok: true };
      } else {
        state.detailReads++;
        body = { ...state.invoice };
        if (state.peerChangeDuringSaveRefresh && state.invoice.version === 2) {
          state.peerChangeDuringSaveRefresh = false;
          state.invoice.invoice_number = 'PEER-AFTER-SAVE';
          state.invoice.version = 3;
          await emit(page, 'change', { invoice_id: 42 }, true);
        }
      }
    } else if (path === '/api/manage/users') body = [state.me];
    else if (path === '/api/manage/suppliers')
      body = [{ id: 1, name: 'Kingsway Legal LLP', version: 1 }];
    else if (path.endsWith('/document')) {
      await route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.4\n%%EOF' });
      return;
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A little clarity.' })).toBeVisible();
  return state;
}
async function emit(page: Page, type: string, data: any = {}, detailOnly = false) {
  await page.evaluate(
    ({ type, data, detailOnly }) => {
      for (const source of (window as any).testSources) {
        if (source.closed || (detailOnly && !source.url.includes('invoice_id='))) continue;
        source.dispatchEvent(
          type === 'change' || type === 'presence'
            ? new MessageEvent(type, { data: JSON.stringify(data) })
            : new Event(type),
        );
      }
    },
    { type, data, detailOnly },
  );
}
async function openInvoice(page: Page) {
  await page.getByRole('button', { name: 'KL-3307', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoice summary' })).toBeVisible();
}
test('shows all extraction confidence including zero, supplier and category', async ({ page }) => {
  await setup(page);
  await openInvoice(page);
  await page.getByText('Extraction confidence', { exact: true }).click();
  for (const name of ['supplier_name', 'terms', 'subtotal', 'tax', 'category'])
    await expect(page.getByTestId('confidence-' + name)).toHaveText('0% extraction confidence');
  await expect(page.getByTestId('confidence-invoice_number')).toHaveText(
    '92% extraction confidence',
  );
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveAccessibleDescription(
    '0% extraction confidence',
  );
  await expect(page.getByLabel('Category', { exact: true })).toHaveAccessibleDescription(
    '0% extraction confidence',
  );
});
test('live status reports disconnection and refreshes the list after reconnect', async ({
  page,
}) => {
  const state = await setup(page);
  await expect(page.getByRole('status', { name: 'Live connection' })).toHaveText(
    'Connecting live updates…',
  );
  await emit(page, 'open');
  await expect(page.getByRole('status', { name: 'Live connection' })).toHaveText(
    'Live updates connected',
  );
  const before = state.listReads;
  await emit(page, 'error');
  await expect(page.getByRole('status', { name: 'Live connection' })).toHaveText(
    'Reconnecting live updates…',
  );
  await emit(page, 'open');
  await expect.poll(() => state.listReads).toBeGreaterThan(before);
  await expect(page.getByRole('status', { name: 'Live connection' })).toHaveText(
    'Live updates connected',
  );
});
test('reconnect preserves a draft and compares the latest version before marking it stale', async ({
  page,
}) => {
  const state = await setup(page);
  await openInvoice(page);
  await emit(page, 'open');
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await page.getByLabel('Invoice number', { exact: true }).fill('UNSAVED-DRAFT');
  let before = state.detailReads;
  await emit(page, 'error');
  await emit(page, 'open');
  await expect.poll(() => state.detailReads).toBeGreaterThan(before);
  await expect(
    page.getByText('This invoice changed in another session.', { exact: false }),
  ).toHaveCount(0);
  await expect(page.getByLabel('Invoice number', { exact: true })).toHaveValue('UNSAVED-DRAFT');
  state.invoice.version++;
  state.invoice.invoice_number = 'REMOTE-CHANGE';
  before = state.detailReads;
  await emit(page, 'error');
  await emit(page, 'open');
  await expect.poll(() => state.detailReads).toBeGreaterThan(before);
  await expect(page.getByRole('alert')).toContainText('Your unsaved changes have been kept');
  await expect(page.getByLabel('Invoice number', { exact: true })).toHaveValue('UNSAVED-DRAFT');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
});
test('a save racing its own live event does not show a stale-edit banner', async ({ page }) => {
  const state = await setup(page);
  state.emitOnSave = true;
  await openInvoice(page);
  await emit(page, 'open');
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await page.getByLabel('Invoice number', { exact: true }).fill('OWN-SAVE');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'OWN-SAVE', exact: true })).toBeVisible();
  await emit(page, 'change', { invoice_id: 42 }, true);
  await expect(page.getByRole('button', { name: 'Edit invoice', exact: true })).toBeVisible();
  await expect(
    page.getByText('This invoice changed in another session.', { exact: false }),
  ).toHaveCount(0);
});
test('modal traps keyboard focus and restores the trigger on Escape', async ({ page }) => {
  await setup(page);
  const trigger = page.getByRole('button', { name: 'Your profile' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Your profile' });
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');
  const lockedY = await page.evaluate(() => window.scrollY);
  await page.mouse.move(2, 2);
  await page.mouse.wheel(0, 500);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(lockedY);
  const first = dialog.getByRole('button', { name: 'Close dialog' }),
    last = dialog.getByRole('button', { name: 'Save your timezone' });
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed');
  await expect(trigger).toBeFocused();
});
for (const role of ['Clerk', 'Approver'])
  test(`${role} can edit their personal timezone without Admin settings`, async ({ page }) => {
    const state = await setup(page, role);
    await page.getByRole('button', { name: 'Your profile' }).click();
    await expect(page.getByRole('heading', { name: 'Organisation preferences' })).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Timezone for activity timestamps' }).click();
    await page.getByRole('option', { name: 'Asia/Kolkata', exact: true }).click();
    await page.getByRole('button', { name: 'Save your timezone' }).click();
    await expect.poll(() => state.timezoneWrites).toBe(1);
    expect(state.me.timezone).toBe('Asia/Kolkata');
    await expect(
      page.getByRole('status').filter({ hasText: 'Your timezone was saved.' }),
    ).toBeVisible();
  });

test('a peer event during the save refresh is reconciled after saving', async ({ page }) => {
  const state = await setup(page);
  await openInvoice(page);
  await emit(page, 'open');
  await page.getByRole('button', { name: 'Edit invoice', exact: true }).click();
  await page.getByLabel('Invoice number', { exact: true }).fill('OWN-SAVE');
  state.peerChangeDuringSaveRefresh = true;
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'PEER-AFTER-SAVE', exact: true })).toBeVisible();
  await expect(
    page.getByText('This invoice changed in another session.', { exact: false }),
  ).toHaveCount(0);
});
