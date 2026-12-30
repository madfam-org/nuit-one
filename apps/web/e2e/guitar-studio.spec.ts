import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

let folder: string;
let uri: string;

test.beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'nuit-guitar-'));
  const pageFile = join(folder, 'guitar.html');
  uri = pathToFileURL(pageFile).href;
  execFileSync(process.execPath, ['tools/guitar-studio.mjs', pageFile]);
});
test.afterAll(() => rmSync(folder, { recursive: true }));

test('play, record, open and render with the network disconnected', async ({ page, context, browserName }) => {
  // WebKit's offline emulation also disables local file reads. Deny every
  // HTTP(S) request on both engines before even opening the file.
  await context.route(/^https?:/, (request) => request.abort());
  const requests: string[] = [],
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) requests.push(request.url());
  });
  await page.goto(uri);
  if (browserName !== 'webkit') await context.setOffline(true);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const performance = page.getByRole('combobox', { name: 'Performance' });
  await performance.selectOption({ label: 'Dos luces' });
  await expect(page.getByText('79 notes', { exact: true })).toBeVisible();
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await button('Pause').click();
  await button('Record take').click();
  await page.getByRole('button', { name: /^String 5, fret 3,/ }).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/1 note ·/)).toBeVisible();
  await page.keyboard.press('d');
  await expect(page.getByText(/7 notes ·/)).toBeVisible();
  await button('Stop take').click();

  const takePath = join(folder, 'playing.json');
  const json = page.waitForEvent('download');
  await button('Save score').click();
  await (await json).saveAs(takePath);
  const take = JSON.parse(readFileSync(takePath, 'utf8'));
  expect(take.schema).toBe('nuit.guitar-performance/1');
  expect(take.notes.map((n: { string: number }) => n.string)).toEqual([5, 6, 5, 4, 3, 2, 1]);
  expect(take.notes[0].fret).toBe(4);
  expect(take.notes[0].onset).toBe(0);
  expect(take.style.acoustic.twin).toMatch(/^[a-f0-9]{64}$/);
  await page.locator('input[type=file]').setInputFiles(takePath);
  await expect(performance).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(performance.locator('option:checked')).toHaveText('playing');
  await button('Play').click();
  await expect(button('Pause')).toBeVisible();
  await expect(page.locator('.motion path').first()).toBeAttached();
  await button('Pause').click();

  const wavPath = join(folder, 'render.wav');
  const download = page.waitForEvent('download');
  await button('Save WAV').click();
  await (await download).saveAs(wavPath);
  const wave = readFileSync(wavPath);
  expect(wave.toString('ascii', 0, 4)).toBe('RIFF');
  expect(wave.readUInt32LE(24)).toBe(48000);
  expect(wave.readUInt16LE(34)).toBe(24);
  expect(wave.subarray(44).some((x) => x !== 0)).toBe(true);

  // The portable synth and batch renderer share timing, calibration and dynamics.
  const local = join(folder, 'local.wav');
  execFileSync(process.execPath, ['tools/guitar-render.mjs', takePath, local]);
  const fromScore = readFileSync(local);
  expect(wave.subarray(0, 44)).toEqual(fromScore.subarray(0, 44));
  let largest = 0;
  for (let i = 44; i < wave.length; i += 3) {
    largest = Math.max(largest, Math.abs(wave.readIntLE(i, 3) - fromScore.readIntLE(i, 3)));
  }
  expect(largest).toBeLessThanOrEqual(1);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test('a fast phone sweep crosses all six strings in order', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Multi-point gesture test uses Chromium touch dispatch');
  const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto(uri);
    const restart = page.getByRole('button', { name: 'Restart from the beginning' });
    const rates = page.getByRole('group', { name: 'Playback speed' }).getByRole('radio');
    await expect(rates).toHaveCount(3);
    for (const control of [restart, ...(await rates.all())]) {
      const target = await control.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBeGreaterThanOrEqual(44);
    }
    await rates.first().tap();
    await expect(rates.first()).toBeChecked();
    await rates.last().tap();
    await expect(rates.last()).toBeChecked();
    await restart.tap();
    await page.getByRole('button', { name: 'Record take' }).tap();
    const box = await page.getByRole('group', { name: /Strum the strings/ }).boundingBox();
    if (!box) throw new Error('Missing strum area');
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(6 * 44);
    const session = await context.newCDPSession(page);
    const x = box.x + box.width * 0.4;
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y: box.y + box.height - 16 }],
    });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: box.y + 16 }] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByText(/6 notes ·/)).toBeVisible();
    expect(await page.getByRole('group', { name: /Strum the strings/ }).boundingBox()).toEqual(box);
    await page.getByRole('button', { name: 'Stop take' }).tap();
    const saved = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Save score' }).tap();
    const path = join(folder, 'sweep.json');
    await (await saved).saveAs(path);
    const take = JSON.parse(readFileSync(path, 'utf8'));
    expect(take.notes.map((n: { string: number }) => n.string)).toEqual([6, 5, 4, 3, 2, 1]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await context.close();
  }
});

test('the embedded score follows the same pack, with flat fallback for reduced motion', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) external.push(request.url());
  });
  await page.route(/^https?:/, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(uri);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await click('Follow score');
  const flat = page.locator('[aria-label="Guitar fretboard"] canvas');
  await expect(flat).toBeVisible();
  await expect(page.getByText(/asks for less motion/)).toBeVisible();
  await expect(page.getByRole('button', { name: '3D neck' })).toHaveCount(0);

  const supports3D = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return Boolean(gl);
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (supports3D) {
    const drawing = page.locator('.twin-stage canvas');
    await expect(drawing).toBeVisible({ timeout: 12000 });
    await expect(page.getByText('Built from the hyperobjects commons')).toHaveAttribute('href', '#pack-sources');
    await click('Flat');
    await expect(flat).toBeVisible();
    await click('3D neck');
    await expect(drawing).toBeVisible();
  } else {
    await expect(page.getByText(/no WebGL 2/)).toBeVisible();
  }
  await click('Play guitar');
  await expect(page.getByRole('button', { name: 'Record take' })).toBeEnabled();
  expect(external).toEqual([]);
});

test('keeps the body, animated shapes, computed taps and setup together offline', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(uri);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button('Play guitar')).toHaveAttribute('aria-pressed', 'true');
  await button('Inside').click();
  await expect(button('Bracing')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/7 fan braces/)).toBeVisible();
  await button('Play guitar').click();
  await button('Instrument').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/490 mm body/)).toBeVisible();
  await button('Bracing').click();
  await expect(page.getByText(/7 fan braces/)).toBeVisible();
  await page.getByText('Dimensions and tap response', { exact: true }).click();
  const chart = page.getByRole('img', { name: /Three tap spectra/ });
  await expect(chart).toBeVisible({ timeout: 12000 });
  const plot = await chart.boundingBox();
  if (!plot) throw new Error('Missing tap spectra');
  for (const tick of [200, 350, 500]) {
    const label = await page.locator('.instrument .x').getByText(String(tick), { exact: true }).boundingBox();
    if (!label) throw new Error('Missing frequency tick');
    expect(Math.abs(label.x + label.width / 2 - plot.x - ((tick - 50) * plot.width) / 600)).toBeLessThan(1);
  }
  await expect(page.locator('.instrument tbody tr')).toHaveCount(11);
  await button('Back').click();
  await expect(page.locator('.instrument tbody tr')).toHaveCount(3);
  for (const name of ['Tap top', 'Tap bridge', 'Tap back']) await button(name).click();
  await expect(chart.locator('path[stroke-width="2.5"]')).toHaveCount(1);
  await button('Modes').click();
  for (const title of ['Vibration mode', 'Performance']) {
    const box = await page.getByRole('combobox', { name: title }).boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('combobox', { name: 'Vibration mode' }).selectOption({ index: 2 });
  await expect(page.getByText(/Rocking · 223.5 Hz/).last()).toBeVisible();
  await button('Show motion').click();
  await expect(button('Pause motion')).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(button('Pause motion')).toHaveCount(0);
  await button('Guitar').click();
  await expect(page.getByRole('img', { name: 'Plan of the complete classical guitar' })).toBeVisible();
  await page.getByText('Guitar setup and sources', { exact: true }).click();
  await page.getByRole('slider', { name: /Fan height/ }).press('Home');
  await page.getByRole('slider', { name: /Bridge mass/ }).press('End');
  await expect(page.getByText(/The drawing shows the original build/)).toBeVisible();
  await expect(chart).toBeVisible({ timeout: 12000 });
  const saving = page.waitForEvent('download');
  await button('Save score').click();
  const file = join(folder, 'model.json');
  await (await saving).saveAs(file);
  expect(JSON.parse(readFileSync(file, 'utf8')).style.acoustic.setup).toMatchObject({
    fanPercent: 70,
    bridgePercent: 125,
  });
  await button('Reset setup').click();
  await expect(page.getByText(/The drawing shows the original build/)).toHaveCount(0);
  expect(errors).toEqual([]);
});
