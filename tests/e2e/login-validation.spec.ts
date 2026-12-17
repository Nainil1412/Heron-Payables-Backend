// Mocked authentication errors isolate placement/clearing from real account throttling.
import { test, expect } from '@playwright/test';
for (const field of ['email', 'password'] as const) {
  test(`invalid ${field} appears only below its field and clears on editing`, async ({ page }) => {
    let requests = 0;
    let nativeInvalid = 0;
    await page.exposeFunction('recordNativeInvalid', () => { nativeInvalid++; });
    await page.addInitScript(() => document.addEventListener('invalid', () => (window as any).recordNativeInvalid(), true));
    await page.route('**/api/me', route => route.fulfill({ status: 401, json: { error: 'Sign in required' } }));
    await page.route('**/api/auth/login', route => {
      requests++;
      return route.fulfill({ status: 401, json: { error: field === 'email' ? 'Email is invalid.' : 'Password is invalid.', field } });
    });
    await page.goto('/');
    const email = page.getByLabel('Email address');
    const password = page.getByLabel('Password', { exact: true });
    await email.fill(field === 'email' ? 'unknown@yopmail.com' : 'admin@yopmail.com');
    await password.fill('incorrect-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const invalid = field === 'email' ? email : password;
    const valid = field === 'email' ? password : email;
    await expect(invalid).toHaveAccessibleDescription(field === 'email' ? 'Email is invalid.' : 'Password is invalid.');
    await expect(invalid).toHaveAttribute('aria-invalid', 'true');
    await expect(valid).not.toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('.field-error')).toHaveCount(1);
    await expect(page.locator('.error-box')).toHaveCount(0);
    await email.fill('invalid-email');
    await expect(page.locator('.field-error')).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(email).toHaveAccessibleDescription('Enter a valid email address.');
    await expect(page.locator('.field-error')).toHaveCount(1);
    expect(requests).toBe(1);
    expect(nativeInvalid).toBe(0);
  });
}
