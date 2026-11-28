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
  // Measure settled colours, not a sheet that is still fading/sliding in.
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'), undefined, { timeout: 5000 }).catch(() => undefined);
  const r = await b.analyze();
  if (process.env.AXE_DEBUG) for (const v of r.violations) for (const n of v.nodes) console.log(v.id, n.target.join(' '), n.failureSummary);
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
  for (const path of ['/', '/forecast', '/weather', '/settings', '/science', '/compare', '/guide', '/privacy']) {
    test(`meets WCAG AA contrast in red mode on ${path}`, async ({ page }) => {
      await setup(page);
      await enableNightVision(page);
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-night-vision', 'true');
      await page.waitForTimeout(1500);
      expect(await axe(page)).toEqual([]);
    });
  }

  for (const path of ['/', '/forecast', '/weather', '/settings']) {
    test(`emits no white, green or blue colours (incl. SVG) on ${path}`, async ({ page }) => {
      await setup(page);
      await enableNightVision(page);
      await page.goto(path);
      await page.waitForTimeout(1500);
      const offenders = await page.evaluate(() => {
        const bad: string[] = [];
        for (const el of Array.from(document.querySelectorAll('body *'))) {
          const cs = getComputedStyle(el);
          const props = ['color', 'backgroundColor', 'borderTopColor', 'fill', 'stroke'] as const;
          for (const prop of props) {
            const m = /rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/.exec(cs[prop] as string);
            if (!m) continue;
            const [r, g, b, a] = [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
            if (a < 0.05) continue;
            // SVG elements default to black fill; only judge visible light.
            if (r + g + b < 40) continue;
            if ((g > 0.75 * r && g > 60) || (b > 0.75 * r && b > 60)) bad.push(`${el.tagName.toLowerCase()} ${prop}=${cs[prop]}`);
          }
        }
        return bad.slice(0, 10);
      });
      expect(offenders).toEqual([]);
    });
  }

  test('dialogs pass axe in red mode', async ({ page }) => {
    await setup(page);
    await enableNightVision(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await expect(page.getByRole('dialog', { name: 'Choose a location' })).toBeVisible();
    expect(await axe(page, 'dialog.sheet')).toEqual([]);
    await page.keyboard.press('Escape');
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Log a sighting' }).click();
    await expect(page.getByRole('dialog', { name: 'Log a sighting' })).toBeVisible();
    expect(await axe(page, 'dialog.sheet')).toEqual([]);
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
    await expect(dialog.getByRole('status')).toContainText(/saved on this device/i);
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

  test('Tonight hour strip buttons are at least 24 px wide on phones', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await setup(page);
    await page.goto('/');
    const cols = page.locator('button.strip__col');
    await expect(cols.first()).toBeVisible();
    const widths = await cols.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(24);
  });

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
    const tampereStation = await page.locator('dl.kv dd').first().textContent();
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await page.getByLabel(/Search places/).fill('Inari');
    await page.getByRole('button', { name: /^Inari/ }).first().click();
    await expect(page.getByRole('button', { name: /Location: Inari/ })).toBeVisible();
    // While Inari's weather is loading, Tampere's station must not be shown.
    if (tampereStation) await expect(page.locator('dl.kv dd', { hasText: tampereStation })).toHaveCount(0);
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

test.describe('Action feedback (toasts)', () => {
  test('Refresh confirms the result', async ({ page, isMobile }) => {
    await setup(page);
    await page.goto('/');
    await expect(page.locator('section.hero')).toBeVisible();
    if (isMobile) {
      await page.locator('summary').filter({ hasText: 'Data behind this forecast' }).click();
      await page.locator('#provenance').getByRole('button', { name: /Refresh data/ }).click();
    } else {
      await page.locator('header').getByRole('button', { name: /Refresh data/ }).click();
    }
    await expect(page.getByRole('status').filter({ hasText: 'Forecast updated' })).toBeVisible();
  });

  test('Refresh reports offline data', async ({ page, isMobile }) => {
    await setup(page, { offlineHeader: true });
    await page.goto('/');
    if (isMobile) {
      await page.locator('summary').filter({ hasText: 'Data behind this forecast' }).click();
      await page.locator('#provenance').getByRole('button', { name: /Refresh data/ }).click();
    } else {
      await page.locator('header').getByRole('button', { name: /Refresh data/ }).click();
    }
    await expect(page.getByRole('alert').filter({ hasText: /Offline — showing saved data/ })).toBeVisible();
  });

  test('picking a place on Compare opens its Tonight view and confirms it', async ({ page }) => {
    await setup(page);
    await page.goto('/compare');
    await page.getByRole('button', { name: /Inari/ }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('status').filter({ hasText: 'Location set to Inari' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Location: Inari/ })).toBeVisible();
  });

  test('Compare ranks places best-first by default', async ({ page }) => {
    await setup(page);
    await page.goto('/compare');
    await expect(page.getByRole('button', { name: 'Best tonight' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'My order' }).click();
    await expect(page.getByRole('button', { name: 'My order' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('deleting a sighting can be undone', async ({ page }) => {
    await setup(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Log a sighting' }).click();
    await page.getByRole('dialog', { name: 'Log a sighting' }).getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Delete sighting' })).toHaveCount(1, { timeout: 5000 });
    await page.getByRole('button', { name: 'Delete sighting' }).click();
    await expect(page.getByRole('button', { name: 'Delete sighting' })).toHaveCount(0);
    await page.getByRole('status').filter({ hasText: 'Sighting deleted' }).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Delete sighting' })).toHaveCount(1);
  });

  test('night-vision toggle explains itself', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Night-vision mode/ }).click();
    await expect(page.getByRole('status').filter({ hasText: /Night-vision mode on/ })).toBeVisible();
  });
});

test.describe('Audit v3 — flow and cognitive load', () => {
  test('Tonight dimension cards open the detail pages', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const dims = page.getByRole('group', { name: /three dimensions/i });
    await dims.getByRole('link', { name: /Sky visibility/ }).click();
    await expect(page).toHaveURL(/\/weather$/);
  });

  test('space weather and data sources are collapsed behind one-line summaries', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    const sw = page.locator('summary').filter({ hasText: 'Live space weather' });
    await expect(sw).toBeVisible();
    await expect(sw).toContainText(/Kp/);
    await expect(page.locator('summary').filter({ hasText: /Data behind this forecast/ })).toContainText(/sources live/);
  });

  test('Forecast shows the timeline before the night summary', async ({ page }) => {
    await setup(page);
    await page.goto('/forecast');
    const timeline = page.getByRole('tablist', { name: 'Select an hour' });
    await expect(timeline).toBeVisible();
    const summary = page.locator('.kv-2col');
    const [t, s] = await Promise.all([timeline.boundingBox(), summary.boundingBox()]);
    expect(t!.y).toBeLessThan(s!.y);
    await expect(page.getByText('Dark enough for aurora')).toBeVisible();
  });

  test('tapping the map shows a floating selected-point card with a clear action', async ({ page }) => {
    await setup(page);
    await page.goto('/map');
    const map = page.getByRole('application', { name: /Map of aurora activity/ });
    await expect(map).toBeVisible({ timeout: 30_000 });
    await page.waitForFunction(() => !!(window as unknown as { __kajoMap?: { loaded(): boolean } }).__kajoMap?.loaded(), undefined, { timeout: 30_000 });
    const box = (await map.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
    const card = page.getByRole('region', { name: 'Selected point' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('button', { name: /Show forecast here|Clear selected point/ }).first()).toBeVisible();
    await card.getByRole('button', { name: 'Clear selected point' }).click();
    await expect(card).toBeHidden();
  });

  test('secondary pages have a Back bar', async ({ page }) => {
    await setup(page);
    await page.goto('/guide');
    await page.getByRole('button', { name: /^(Back|Tonight)$/ }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('Settings hides alert triggers until notifications are on', async ({ page }) => {
    await setup(page);
    await page.goto('/settings');
    await expect(page.getByText('Enable notifications')).toBeVisible();
    await expect(page.getByText('Outlook becomes promising')).toHaveCount(0);
  });

  test('sighting sheet uses tap chips for time and brightness', async ({ page }) => {
    await setup(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Log a sighting' }).click();
    const sheet = page.getByRole('dialog', { name: 'Log a sighting' });
    await sheet.getByRole('button', { name: '30 min ago' }).click();
    await expect(sheet.getByRole('button', { name: '30 min ago' })).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.getByRole('group', { name: 'Perceived intensity' })).toBeVisible();
  });

  test('location search: Enter picks the top match', async ({ page }) => {
    await setup(page);
    await page.goto('/');
    await page.getByRole('button', { name: /Location: Tampere/ }).click();
    await page.getByLabel(/Search places in Finland/).fill('Inari');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /Location: Inari/ })).toBeVisible();
  });

  test('opening / at 12:00 local in winter plans the coming night instead of showing Too bright (v5 U1/T1)', async ({ page }) => {
    await setup(page);
    // 12:00 EET (10:00 UTC) on 28 Nov — within the recorded 48 h fixture window.
    await page.clock.setFixedTime(new Date('2026-11-28T10:00:00Z'));
    await page.goto('/');
    const hero = page.locator('section.hero');
    await expect(hero.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(hero).not.toContainText(/Too bright/i);
    await expect(hero).not.toContainText(/viewing season runs from/i);
    // Strip must render the coming night's hours (>= 6 dark hours in late November).
    const cols = page.locator('button.strip__col');
    expect(await cols.count()).toBeGreaterThanOrEqual(8);
  });

  for (const path of ['/', '/forecast', '/weather', '/science', '/compare', '/settings', '/guide']) {
    test(`section spacing is consistent (40px desktop / 32px mobile) on ${path} (v5 D3)`, async ({ page, isMobile }) => {
      await setup(page);
      await page.goto(path);
      await page.waitForTimeout(1000);
      const gaps = await page.evaluate(() => {
        const container = document.querySelector('main .page');
        if (!container) return [];
        const visible = Array.from(container.children).filter((el) => {
          if (el.tagName === 'DIALOG') return false;
          const cs = getComputedStyle(el);
          return cs.display !== 'none' && el.getBoundingClientRect().height > 0;
        });
        return visible.slice(1).map((el, i) => Math.round(el.getBoundingClientRect().top - visible[i]!.getBoundingClientRect().bottom));
      });
      const expected = isMobile ? 32 : 40;
      expect(gaps.length).toBeGreaterThan(0);
      for (const g of gaps) expect(g).toBe(expected);
    });
  }
});
