import { expect, test } from '@playwright/test';

test.describe('Critical public paths (E2E smoke)', () => {
  test('marketing home loads with navigation', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Neela Capital/i);
    await expect(page.getByRole('link', { name: /Rentals|Home|Contact/i }).first()).toBeVisible();
  });

  test('resident portal listings load', async ({ page }) => {
    await page.goto('/portal/');
    await expect(page.getByText(/Find your next home|Available Properties|RESIDENT PORTAL/i).first()).toBeVisible({
      timeout: 30_000,
    });
  });

  test('admin login page loads', async ({ page }) => {
    await page.goto('/admin/');
    await expect(page.getByRole('heading', { name: /Admin Portal Login/i })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
  });

  test('manager login page loads', async ({ page }) => {
    await page.goto('/manager/login');
    await expect(page.getByRole('heading', { name: /Property Manager/i })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
  });
});

test.describe('Usability / compatibility spot checks', () => {
  test('portal header logo count on mobile (known double-logo regression)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only logo regression');
    await page.goto('/portal/');
    await expect(page.getByText(/Available Properties|Find your next home/i).first()).toBeVisible({
      timeout: 30_000,
    });
    const logoImgs = page.locator('header img[src*="neela-logo"], header img[src*="nci-logo"]');
    const count = await logoImgs.count();
    // Known open bug: mark + full both render because inline-flex overrides hidden.
    // Track count in the report; keep assertion soft so other E2E results still surface.
    testInfo.annotations.push({ type: 'logo-count', description: String(count) });
    expect.soft(count, 'expected a single logo in the portal header').toBeLessThanOrEqual(1);
  });
});
