/**
 * End-to-end regressions for the CTO audit: night-vision accessibility, dialogs, narrow
 * screens, data bleed between places, and timeline selection stability.
 */
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { RECORDED_AT, setup } from './helpers.ts';

async function axe(page: Page, include?: string) {
  let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'best-practice']);
  if (include) b = b.include(include);
  const r = await b.analyze();
  return r.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical' || v.impact === 'moderate')
    .map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
}

async function enableNightVision(page: Page) {
  await page.addInitScript(() => {
    const raw = localStorage.getItem('kajo.preferences.v1');
    const prefs = raw ? JSON.parse(raw) : {};
    localStorage.setItem('kajo.preferences.v1', JSON.stringify({ ...prefs, nightVision: true }));
  });
}

test.describe('Night-vision mode accessibility', () => {
  for (const path of ['/', '/forecast', '/weather', '/settings', '/science']) {
    test(`meets WCAG AA contrast in red mode on ${path}`, async ({ page }) => {
      await setup(page);
      await enableNightVision(page);
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-night-vision', 'true');
      await page.waitForTimeout(1500);
      expect(await axe(page)).toEqual([]);
    });
  }

  test('emits no white, green or blue interface colours', async ({ page }) => {
    await setup(page);
    await enableNightVision(page);
    await page.goto('/');
    await page.waitForTimeout(1500);
    const offenders = await page.evaluate(() => {
      const bad: string[] = [];
      for (const el of Array.from(document.querySelectorAll('body *'))) {
        const cs = getComputedStyle(el);
        for (const prop of ['color', 'backgroundColor', 'borderTopColor'] as const) {
          const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(cs[prop]);
          if (!m) continue;
          const [r, g, b, a] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
          if (a < 0.05) continue;
          // Red mode: green and blue channels must stay well below red.
          if ((g > 0.75 * r && g > 60) || (b > 0.75 * r && b > 60)) bad.push(`${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 30)} ${prop}=${cs[prop]}`);
        }
      }
      return bad.slice(0, 10);
    });
    expect(offenders).toEqual([]);
  });
});

test.describe('Dialogs', () => {
  test('location picker is a named, accessible dialog with focus in the search field', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose a location' });
    await expect(dialog).toBeVisible();
    await expect(page.getByLabel(/Search places/)).toBeFocused();
    expect(await axe(page, 'dialog.sheet')).toEqual([]);
  });

  test('sighting form is accessible and saves exactly once', async ({ page }) => {
    await setup(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Log a sighting' }).click();
    const dialog = page.getByRole('dialog', { name: 'Log a sighting' });
    await expect(dialog).toBeVisible();
    expect(await axe(page, 'dialog.sheet')).toEqual([]);
    await dialog.getByRole('button', { name: 'I looked — nothing' }).click();
    await dialog.getByRole('button', { name: 'Save' }).dblclick();
    await expect(dialog.getByRole('status')).toContainText('Saved on this device');
    await expect(dialog).toBeHidden({ timeout: 4000 });
    const count = await page.evaluate(() => JSON.parse(localStorage.getItem('kajo.sightings.v1') ?? '{"items":[]}').items.length);
    expect(count).toBe(1);
    // Reopening shows a fresh form, not the old status.
    await page.getByRole('button', { name: 'Log a sighting' }).click();
    await expect(page.getByRole('dialog', { name: 'Log a sighting' }).getByRole('status')).toHaveCount(0);
  });
});

test.describe('Narrow screens', () => {
  for (const width of [320, 375]) {
    for (const path of ['/', '/forecast', '/weather', '/map', '/compare', '/settings', '/science', '/guide']) {
      test(`no horizontal overflow at ${width}px on ${path}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 740 });
        await setup(page);
        await page.goto(path);
        await page.waitForTimeout(1200);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow).toBeLessThanOrEqual(1);
      });
    }
  }

  test('forecast hour buttons are at least 24 px wide on phones', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await setup(page);
    await page.goto('/forecast');
    const tab = page.getByRole('tab').first();
    await expect(tab).toBeVisible();
    const box = await tab.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(24);
    expect(box!.height).toBeGreaterThanOrEqual(24);
  });
});

test.describe('Data integrity', () => {
  test("switching place never shows the previous place's weather (P0-1)", async ({ page }) => {
    await setup(page);
    // Make the new place's weather slow, so any bleed would be visible meanwhile.
    await page.route('**/api/weather?lat=68.9**', async (route) => {
      await new Promise((r) => setTimeout(r, 2500));
      await route.fallback();
    });
    await page.goto('/weather');
    await expect(page.getByText(/Tampere/).first()).toBeVisible();
    const tampereStation = await page.locator('text=/FMI · /').first().textContent();
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await page.getByLabel(/Search places/).fill('Inari');
    await page.getByRole('button', { name: /^Inari/ }).first().click();
    await expect(page.getByRole('button', { name: /Location: Inari/ })).toBeVisible();
    // While Inari's weather is loading, Tampere's station must not be shown.
    if (tampereStation) await expect(page.getByText(tampereStation, { exact: true })).toHaveCount(0);
  });

  test('the selected forecast hour survives the minute-by-minute refresh (P1-2)', async ({ page }) => {
    await setup(page);
    await page.goto('/forecast');
    const tabs = page.getByRole('tablist', { name: 'Select an hour' });
    await tabs.getByRole('tab').nth(3).click();
    const chosen = await tabs.getByRole('tab', { selected: true }).getAttribute('aria-label');
    // Advance the clock two minutes and trigger the app's time refresh.
    await page.clock.setFixedTime(new Date(RECORDED_AT.getTime() + 4 * 60_000));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(500);
    expect(await tabs.getByRole('tab', { selected: true }).getAttribute('aria-label')).toBe(chosen);
  });

  test('offline data shows when it was received, not the current time (P1-1)', async ({ page }) => {
    await setup(page, { offlineHeader: true });
    await page.goto('/');
    await expect(page.getByRole('status').filter({ hasText: /not a live forecast/ })).toBeVisible();
    // Fixtures carry no cache timestamp; the banner must not claim the current minute.
    const text = await page.getByRole('status').filter({ hasText: /not a live forecast/ }).textContent();
    expect(text).not.toMatch(new RegExp(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(RECORDED_AT.getTime() + 2 * 60_000))));
  });
});
