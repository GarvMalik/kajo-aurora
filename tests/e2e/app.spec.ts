import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { setup } from './helpers.ts';

test.describe('Tonight', () => {
  test('answers the main question within the first viewport', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const hero = page.locator('section.hero');
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(hero).toContainText(/Viewing outlook/i);
    await expect(hero).toContainText(/confidence/i);
    await expect(hero).toContainText(/Most promising/i);
    // Location and local time are in the header.
    await expect(page.getByRole('button', { name: /Location: Tampere/ })).toBeVisible();
    // The hero must be within the first screen.
    const box = await hero.boundingBox();
    expect(box!.y).toBeLessThan(200);
  });

  test('shows the three dimensions separately', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const dims = page.getByRole('group', { name: /three dimensions/i });
    await expect(dims.getByText('Aurora activity')).toBeVisible();
    await expect(dims.getByText('Sky visibility')).toBeVisible();
    await expect(dims.getByText('Darkness')).toBeVisible();
  });

  test('never shows an uncalibrated percentage as a probability', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await expect(page.locator('section.hero')).not.toContainText(/chance of visibility/i);
    await expect(page.locator('section.hero')).toContainText(/Outlook scale, not a percentage/i);
  });

  test('explains why and lists data sources with freshness', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Why this forecast?' })).toBeVisible();
    // Provenance is collapsed behind a one-line summary (auto-opens only when data are stale or missing).
    await page.locator('summary').filter({ hasText: 'Data behind this forecast' }).click();
    const sources = page.getByRole('list', { name: /Data sources and freshness/i });
    await expect(sources).toContainText('NOAA OVATION');
    await expect(sources).toContainText('MET Norway');
  });

  test('Scenario E: weather unavailable is explained and lowers confidence', async ({ page }) => {
    await setup(page, { failWeather: true });
    await page.goto('/');
    await expect(page.locator('section.hero')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Weather forecast unavailable|Weather data unavailable/).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('section.hero')).toContainText(/Low confidence|Insufficient data/);
  });

  test('marks cached offline data as not live', async ({ page }) => {
    await setup(page, { offlineHeader: true });
    await page.goto('/');
    await expect(page.getByRole('status').filter({ hasText: /not a live forecast/ })).toBeVisible();
  });
});

test.describe('Location', () => {
  test('search on device and switch place', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await page.getByLabel(/Search places/).fill('Inari');
    await page.getByRole('button', { name: /^Inari/ }).first().click();
    await expect(page.getByRole('button', { name: /Location: Inari/ })).toBeVisible();
  });

  test('accepts coordinates', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await page.getByLabel(/Search places/).fill('68.9, 27.0');
    await page.getByRole('button', { name: /Near Inari.*68\.90°N/ }).first().click();
    const locBtn = page.getByRole('button', { name: /Location: Near Inari/ });
    await expect(locBtn).toBeVisible();
    await expect(locBtn).toHaveAttribute('title', /68\.90°N 27\.00°E/);
  });
});

test.describe('Forecast', () => {
  test('interactive timeline supports keyboard selection', async ({ page }) => {
    await setup(page);
    await page.goto('/forecast');
    const tabs = page.getByRole('tablist', { name: 'Select an hour' });
    await expect(tabs).toBeVisible();
    const selected = tabs.getByRole('tab', { selected: true });
    const before = await selected.getAttribute('aria-label');
    await selected.focus();
    await page.keyboard.press('ArrowRight');
    const after = await tabs.getByRole('tab', { selected: true }).getAttribute('aria-label');
    expect(after).not.toBe(before);
  });

  test('tomorrow night is labelled as lower confidence', async ({ page }) => {
    await setup(page);
    await page.goto('/forecast');
    await page.getByRole('button', { name: 'Tomorrow night' }).click();
    await expect(page.getByText(/Longer-range: lower confidence/)).toBeVisible();
  });
});

test.describe('Science & settings', () => {
  test('states that historical accuracy is not established', async ({ page }) => {
    await setup(page);
    await page.goto('/science');
    await expect(page.getByText(/Historical accuracy not yet established/).first()).toBeVisible();
  });

  test('night-vision mode turns the interface red', async ({ page }) => {
    await setup(page);
    await page.goto('/settings');
    await page.getByRole('checkbox', { name: /Night-vision mode/ }).check();
    await expect(page.locator('html')).toHaveAttribute('data-night-vision', 'true');
  });

  test('night-vision can be toggled from the header on any page', async ({ page }) => {
    await setup(page);
    await page.goto('/forecast');
    const toggle = page.getByRole('button', { name: /Night-vision mode/ });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-night-vision', 'true');
  });
});

test.describe('Accessibility (axe, WCAG 2.2 AA + best practice)', () => {
  for (const path of ['/', '/forecast', '/weather', '/science', '/settings', '/guide', '/compare', '/privacy']) {
    test(`no serious violations on ${path}`, async ({ page }) => {
      await setup(page);
      await page.goto(path);
      await page.waitForTimeout(1500);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze();
      // Moderate issues (e.g. heading order) count too.
      const relevant = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical' || v.impact === 'moderate');
      expect(relevant.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    });
  }
});

test.describe('Responsive', () => {
  test('no horizontal overflow and navigation is reachable', async ({ page, isMobile }) => {
    await setup(page);
    await page.goto('/');
    await expect(page.locator('section.hero')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const nav = isMobile ? page.locator('nav.bottom-nav') : page.locator('nav.top-nav');
    await expect(nav).toBeVisible();
    await nav.getByRole('link', { name: 'Forecast' }).click();
    await expect(page).toHaveURL(/\/forecast$/);
  });
});

test.describe('Map', () => {
  test('renders the map with legend and data notes', async ({ page }) => {
    await setup(page);
    await page.goto('/map');
    // The map chunk (MapLibre) is lazy-loaded; allow time for the dev server's first compile.
    await expect(page.getByRole('application', { name: /Map of aurora activity/ })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/OVATION forecast for/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Aurora oval (now)')).toBeChecked();
  });
});
