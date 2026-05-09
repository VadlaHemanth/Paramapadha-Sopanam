import { test, expect } from '@playwright/test';

test('load game page and setup screen', async ({ page }) => {
  await page.goto('http://localhost:8787');

  // Setup screen should be active
  await expect(page.locator('#setup-screen')).toHaveClass(/active/);
  await expect(page.locator('h1')).toHaveText('Paramapadha Sopana Patam');

  // Game screen should not be active initially
  await expect(page.locator('#game-screen')).not.toHaveClass(/active/);
});
