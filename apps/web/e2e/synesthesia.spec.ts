import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';

const url = '/practice/synesthesia';
const room = (page: Page) => page.locator('section.session');

async function visit(page: Page, search = '', opening = 'E4') {
  await page.goto(url + search);
  await expect(room(page).getByRole('button', { name: `Pluck ${opening}` })).toBeVisible({ timeout: 15000 });
}

async function freeze(page: Page) {
  const ui = room(page);
  const button = ui.getByRole('button', { name: 'Freeze', exact: true });
  await expect(button).toBeVisible();
  // Pass even the 750ms prepared attack boundary. A detached buffer used to make
  // the second chunk appear at frame zero and abort the gesture.
  await page.waitForTimeout(945);
  await button.click();
  await expect(ui.getByRole('alert')).toHaveCount(0);
  const track = ui.getByRole('slider', { name: 'Gesture position' });
  expect(Number(await track.getAttribute('max'))).toBeGreaterThan(36000);
  return track;
}

async function save(page: Page, name: RegExp, rate: number) {
  const [file] = await Promise.all([page.waitForEvent('download'), room(page).getByText(name).click()]);
  const bytes = await readFile(await file.path());
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt16LE(34)).toBe(24);
  expect(bytes.readUInt32LE(24)).toBe(rate);
  expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
  expect(bytes.subarray(44).some((v) => v > 8 && v < 247)).toBeTruthy();
  return (bytes.length - 44) / 6;
}

test('a keyboard gesture can be seen, frozen, stepped, replayed and rendered without fetching audio', async ({
  page,
}) => {
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => requests.push(r.url()));
  await visit(page);
  const ui = room(page);
  const button = (name: string) => ui.getByRole('button', { name, exact: true });
  await expect(ui.locator('.performance')).toBeVisible();
  await expect(ui.getByRole('heading', { name: 'Motion' })).toHaveCount(0);
  await page.keyboard.press('1');
  const at = await freeze(page);
  await button('Inspect').click();
  for (const name of ['Motion', 'Pressure wave', 'Pitch colour'])
    await expect(ui.getByRole('heading', { name })).toBeVisible();
  await expect(ui.getByLabel('Moving part')).toHaveValue('-1');
  await button('Enlarge motion').click();
  await expect(ui.getByText('Pressure wave')).toBeHidden();
  await button('Show all three views').click();
  await button('Enlarge wave').click();
  await expect(ui.getByText('Motion', { exact: true })).toBeHidden();
  await button('Show all three views').click();
  await ui.getByLabel('Moving part').selectOption({ label: 'String' });
  await ui.getByLabel('Wave window').selectOption({ label: '1 cycle' });
  await button('Start').click();
  await button('Next sample').click();
  await expect(at).toHaveValue('1');
  await at.press('PageUp');
  expect(Number(await at.inputValue())).toBe(147);
  await button('Previous sample').click();
  await expect(at).toHaveValue('146');
  await ui.getByLabel('Replay speed').selectOption({ label: '1/1000×' });
  await button('Resume').click();
  await expect.poll(async () => Number(await at.inputValue())).toBeGreaterThan(150);
  await button('Pause').click();
  await expect(ui.getByText('Visual only at this speed')).toBeVisible();
  await button('Start').click();
  await ui.getByLabel('Replay speed').selectOption({ label: '1×' });
  await button('Replay').click();
  await expect.poll(async () => Number(await at.inputValue())).toBeGreaterThan(900);
  await expect(button('Replay')).toBeVisible({ timeout: 9000 });
  await ui.locator('summary').click();
  await expect(ui.locator('dt').filter({ hasText: 'Gesture' }).locator('+dd')).toHaveText('E4, 1, open');
  await expect(ui.locator('dt').filter({ hasText: 'Graph port' }).locator('+dd')).toHaveText('0');
  const cad = ui.getByRole('link', { name: 'Inspect parts in Yantra4D' });
  const lab = ui.getByRole('link', { name: 'Vibes Lab' });
  await expect(cad).toHaveAttribute('href', 'https://app.yantra4d.com/projects?instrument=classical-guitar&port=0');
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=0#classical-guitar');
  const n = await save(page, /Save gesture/, 48000);
  expect(n).toBe(Number(await at.getAttribute('max')) + 1);
  await button('Render at 24-bit').click();
  await expect(ui.getByRole('link', { name: /Save WAV/ })).toBeVisible({ timeout: 15000 });
  expect(await save(page, /Save WAV/, 96000)).toBe(2 * n);
  await ui.locator('summary').click();
  await button('Go live').click();
  await button('Colour').click();
  const first = ui.locator('[data-port="0"]');
  await first.focus();
  await first.press('ArrowRight');
  const second = ui.locator('[data-port="1"]');
  await expect(second).toBeFocused();
  await second.press('Enter');
  await freeze(page);
  await expect.poll(() => new URL(page.url()).searchParams.get('port')).toBe('1');
  await ui.locator('summary').click();
  await expect(cad).toHaveAttribute('href', 'https://app.yantra4d.com/projects?instrument=classical-guitar&port=1');
  await ui.getByLabel('Recent gestures').selectOption('1');
  await expect.poll(() => new URL(page.url()).searchParams.get('port')).toBe('0');
  await expect(cad).toHaveAttribute('href', 'https://app.yantra4d.com/projects?instrument=classical-guitar&port=0');
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=0#classical-guitar');
  await expect(ui.getByText('329.63 Hz', { exact: true })).toBeVisible();
  expect(requests.filter((u) => /\.(wav|mp3|ogg|flac|m4a|aac)(\?|$)/i.test(u))).toEqual([]);
  expect(errors).toEqual([]);
});

test('a Vibes air setting follows the played note through freeze, history and the return link', async ({ page }) => {
  const ui = room(page);
  const button = (name: string) => ui.getByRole('button', { name, exact: true });
  await page.goto(`${url}?instrument=reed-organ&port=12&air=1400&view=inspect`);
  await expect(ui.locator('.stage .primary')).toBeVisible({ timeout: 15000 });
  await button('Shape sound').click();
  const control = ui.getByRole('slider', { name: 'Air rise' });
  await expect(control).toHaveValue('1400');
  await button('Shape sound').click();
  await ui.locator('.stage .primary').click();
  await freeze(page);
  await button('Shape sound').click();
  await control.press('Home');
  await expect(control).toHaveValue('0');
  await button('Shape sound').click();
  await ui.locator('summary').click();
  const measured = ui.locator('dt').filter({ hasText: 'Air rise' }).locator('+dd');
  const lab = ui.getByRole('link', { name: 'Vibes Lab' });
  const raised = 'https://vibes-lab.madfam.io/?port=12&air=1400#reed-organ';
  await expect(measured).toHaveText('1400 ms');
  await expect(lab).toHaveAttribute('href', raised);
  await button('Go live').click();
  await ui.locator('.again').click();
  await freeze(page);
  await expect(measured).toHaveText('0 ms');
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=12#reed-organ');
  await ui.getByLabel('Recent gestures').selectOption('1');
  await expect(measured).toHaveText('1400 ms');
  await expect(lab).toHaveAttribute('href', raised);
  await expect.poll(() => new URL(page.url()).searchParams.get('air')).toBe('1400');
  await button('Switch to Spanish').click();
  await button('Ajustar sonido').click();
  await expect(ui.getByRole('slider', { name: 'Entrada de aire' })).toHaveValue('0');
});

test('a silent preview schedules its exact opening during the first matching gesture', async ({ page }) => {
  await page.addInitScript(() => {
    let gesture = false;
    const blocks: number[][] = [];
    const Context = window.AudioContext;
    window.AudioContext = new Proxy(Context, {
      construct(Type, args) {
        if (!gesture) throw new Error('A gesture is required for Web Audio');
        return Reflect.construct(Type, args);
      },
    });
    document.addEventListener(
      'pointerdown',
      () => {
        gesture = true;
      },
      true,
    );
    window.addEventListener(
      'pointerup',
      () => {
        gesture = false;
      },
      true,
    );
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      blocks.push([this.buffer?.length ?? -1, args[1] ?? 0, Number(gesture)]);
      return start.apply(this, args);
    };
    Object.defineProperty(window, 'blocks', { value: blocks });
  });
  await visit(page, '?instrument=classical-guitar&port=62', 'E3');
  const ui = room(page);
  const blocks = () => page.evaluate(() => Reflect.get(window, 'blocks') as number[][]);
  expect(await blocks()).toEqual([]);
  await ui.locator('[data-port="62"]').click();
  expect((await blocks())[0]).toEqual([36000, 0, 1]);
  await expect.poll(async () => (await blocks()).length).toBeGreaterThan(1);
  expect((await blocks())[1][0]).toBeLessThan(36000);
  await freeze(page);
  await expect(ui.getByRole('alert')).toHaveCount(0);
});

test('a chord preserves strike order, full-resolution stereo and each individual take', async ({ page }) => {
  await visit(page);
  const ui = room(page);
  for (const key of ['1', '2', '3']) await page.keyboard.down(key);
  await expect(ui.locator('[data-port="40"]')).toHaveClass(/chosen/);
  const position = await freeze(page);
  for (const key of ['1', '2', '3']) await page.keyboard.up(key);
  const history = ui.getByLabel('Recent gestures');
  await expect(history).toHaveValue('3');
  await expect(history.locator('option')).toHaveCount(3);
  await history.selectOption('2');
  await ui.locator('summary').click();
  await expect(ui.locator('dt').filter({ hasText: 'Graph port' }).locator('+dd')).toHaveText('20');
  const download = async (element: ReturnType<typeof room>) => {
    const [file] = await Promise.all([page.waitForEvent('download'), element.click()]);
    return readFile(await file.path());
  };
  const pcm = await download(ui.getByRole('button', { name: /Save gesture/ }));
  expect(pcm.length).toEqual(44 + (Number(await position.getAttribute('max')) + 1) * 6);
  await ui.getByLabel('Render sample rate').selectOption({ label: '48 kHz' });
  await ui.getByRole('button', { name: 'Render at 24-bit' }).click();
  const wav = ui.getByRole('link', { name: /Save WAV/ });
  await expect(wav).toBeVisible({ timeout: 15000 });
  const partials = Number((await wav.innerText()).match(/\d+/)?.[0]);
  expect(partials).toBeGreaterThan(144);
  expect(pcm.equals(await download(wav))).toBe(true);
  await history.selectOption('1');
  await expect.poll(() => new URL(page.url()).searchParams.get('port')).toBe('0');
});

test('freezing before the device advances cannot expose a future pressure wave as a take', async ({ page }) => {
  await page.addInitScript(() => {
    // Keep the output clock at the instant just before the first scheduled sample.
    const audio = window.AudioContext;
    window.AudioContext = new Proxy(audio, {
      construct(Type, args) {
        const ctx = Reflect.construct(Type, args);
        Object.defineProperty(ctx, 'currentTime', { configurable: true, get: () => 0 });
        Object.defineProperty(ctx, 'getOutputTimestamp', { value: () => ({ contextTime: 0, performanceTime: 0 }) });
        return ctx;
      },
    });
  });
  await visit(page, '?view=inspect');
  const ui = room(page);
  await ui.getByRole('button', { name: 'Pluck E4' }).click();
  await ui.getByRole('button', { name: 'Freeze', exact: true }).click();
  await expect(ui.getByText(/Audio hadn’t started/)).toBeVisible();
  await expect(ui.getByText(/dBFS/)).toHaveCount(0);
  await expect(ui.getByLabel('Gesture position')).toHaveCount(0);
  await ui.locator('summary').click();
  await expect(ui.getByText(/Save gesture/)).toHaveCount(0);
  await expect(ui.getByText('Render at 24-bit')).toHaveCount(0);
  await ui.getByRole('button', { name: 'Pluck E4' }).click();
  await expect(ui.getByRole('button', { name: 'Freeze', exact: true })).toBeVisible();
  await expect(ui.getByText(/Audio hadn’t started/)).toHaveCount(0);
});

test.describe('mobile instrument', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, contextOptions: { reducedMotion: 'reduce' } });

  test('leaves every opening note available above the phone navigation in Inspect', async ({ page }) => {
    await page.goto(`${url}?instrument=pan-flute&port=0&air=400&view=inspect`);
    const keyboard = room(page).locator('.keyboard');
    const keys = keyboard.locator('button');
    await expect(keys).toHaveCount(6);
    for (const [width, height] of [
      [390, 844],
      [375, 812],
      [360, 740],
      [320, 667],
    ]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(() =>
          keys.evaluateAll(
            (buttons) =>
              buttons.length >= 5 &&
              buttons.every((key) => {
                const r = key.getBoundingClientRect();
                const x = r.left + r.width / 2;
                return r.width >= 44 && r.height >= 44 && key.contains(document.elementFromPoint(x, r.bottom - 5));
              }),
          ),
        )
        .toBe(true);
    }
    await keys.nth(1).tap();
    await expect(keys.nth(1)).toHaveClass(/chosen/);
  });

  test('marks each axis of a tuned bar with a different stroke', async ({ page }) => {
    await page.goto(`${url}?instrument=xylophone&view=inspect`);
    const ui = room(page);
    await expect(ui.locator('.bend')).toHaveCSS('border-top-style', 'solid');
    await expect(ui.locator('.twist')).toHaveCSS('border-top-style', 'dashed');
    await expect(ui.locator('.side')).toHaveCSS('border-top-style', 'dotted');
  });

  test('exposes the whole opening neck and uses full touch targets with a single search focus ring', async ({
    page,
  }) => {
    await visit(page, '?instrument=classical-guitar&port=62', 'E3');
    const ui = room(page);
    const check = async () => {
      await expect
        .poll(() =>
          ui.evaluate((el) => {
            const nodes = el.querySelectorAll('button, input, select, summary, a');
            const small: string[] = [];
            for (const node of nodes) {
              const hit = node.matches('[type=checkbox]') ? (node.closest('label') ?? node) : node;
              const { width, height } = hit.getBoundingClientRect();
              if (width && height && (width < 43.99 || height < 43.99))
                small.push(
                  (node.getAttribute('aria-label') || node.textContent || node.className).trim() +
                    ' ' +
                    width +
                    ' × ' +
                    height,
                );
            }
            if (el.scrollWidth > el.clientWidth + 1) small.push('Overflow');
            return small;
          }),
        )
        .toEqual([]);
    };
    await check();
    const last = ui.locator('.string button').last();
    await expect(last).toBeInViewport({ ratio: 0.99 });
    expect(
      await last.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 2));
      }),
    ).toBe(true);
    await ui.getByRole('button', { name: 'Inspect', exact: true }).tap();
    await ui.locator('summary').tap();
    await expect(ui.locator('dt').filter({ hasText: 'Gesture' }).locator('+dd')).toHaveText('E3, 4, fret 2');
    await expect(ui.locator('dt').filter({ hasText: 'Graph port' }).locator('+dd')).toHaveText('62');
    await ui.getByRole('button', { name: 'Switch to Spanish' }).tap();
    await expect(ui.locator('dt').filter({ hasText: 'Gesto' }).locator('+dd')).toHaveText('mi3, 4, traste 2');
    await expect(ui.locator('dt').filter({ hasText: 'Puerto del grafo' }).locator('+dd')).toHaveText('62');
    await page.setViewportSize({ width: 320, height: 640 });
    await check();
    await ui.getByRole('button', { name: 'Guitarra clásica' }).tap();
    await ui.getByRole('searchbox').focus();
    await expect(ui.getByRole('searchbox')).toHaveCSS('outline-style', 'none');
    await expect(ui.locator('dialog label')).toHaveCSS('outline-style', 'solid');
    await check();
  });

  test('touch, settings, Spanish discovery, reduced motion and a small-screen inspection', async ({ page }) => {
    await visit(page);
    const ui = room(page);
    const button = (name: string) => ui.getByRole('button', { name, exact: true });
    await expect(ui.getByText(/Reduced motion/)).toBeVisible();
    await button('Shape sound').tap();
    expect(
      await ui.getByRole('slider').evaluateAll((items) => items.every((el) => el.getBoundingClientRect().height >= 44)),
    ).toBe(true);
    const tuning = ui.getByRole('slider', { name: /Tuning/ });
    await tuning.press('ArrowRight');
    await expect(tuning).toHaveValue('441');
    await button('Reset').tap();
    await expect(tuning).toHaveValue('440');
    await button('Shape sound').tap();
    await ui.locator('[data-port="2"]').tap();
    await expect(ui.getByText('F♯4', { exact: true }).first()).toBeVisible();
    await freeze(page);
    await button('Inspect').tap();
    await ui.getByLabel('Moving part').selectOption('0');
    await expect(ui.getByText('Relative scale')).toBeVisible();
    expect(
      await ui
        .locator('.transport')
        .locator('button, select, input')
        .evaluateAll((items) => items.every((el) => el.getBoundingClientRect().height >= 44)),
    ).toBe(true);
    for (const width of [320, 390, 560, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(() =>
          ui.evaluate((el) => {
            if (el.scrollWidth > el.clientWidth + 1) return false;
            const bar = el.querySelector('.bar')?.getBoundingClientRect();
            const pitch = el.querySelector('.light .legend span:last-child')?.getBoundingClientRect();
            if (!bar || !pitch || bar.top - pitch.bottom < 5) return false;
            return [...el.querySelectorAll('.plot canvas')].every((x) => {
              const a = x.getBoundingClientRect(),
                b = x.parentElement?.getBoundingClientRect();
              return b && a.width > 100 && a.height >= 48 && Math.abs(a.height - b.height) < 1;
            });
          }),
        )
        .toBe(true);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await button('Go live').tap();
    await button('Colour').tap();
    await button('Immersive view').tap();
    await expect(button('Exit immersive view')).toBeVisible();
    await page.keyboard.press('Escape');
    await button('Switch to Spanish').tap();
    await button('Guitarra clásica').tap();
    const find = ui.getByRole('searchbox');
    const family = ui.getByRole('combobox', { name: 'Familia' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => find.evaluate((el) => el.clientWidth)).toBeGreaterThan(165);
      await expect.poll(() => family.evaluate((el) => el.clientWidth)).toBeGreaterThan(200);
    }
    await family.selectOption('lute');
    await expect(ui.getByRole('dialog').getByRole('button', { name: /^Guitarra clásica/ })).toBeVisible();
    await expect(ui.getByRole('dialog').getByRole('button', { name: /^Piano/ })).toHaveCount(0);
    await find.fill('zzzzzz');
    await expect(ui.getByText('Prueba otro nombre o familia.')).toBeVisible();
    await button('Mostrar todos').tap();
    await find.fill('guitarra clasica');
    await find.press('Enter');
    await expect(ui.getByRole('dialog')).toHaveCount(0);
    await expect(button('Inspección')).toBeVisible();
  });

  test('retry preserves the requested part and drive across a language change', async ({ page }) => {
    const ui = room(page);
    await page.route(
      '**/instruments/programs/reed-organ.json.gz*',
      (route) => route.fulfill({ body: '{}', contentType: 'application/octet-stream' }),
      { times: 1 },
    );
    await page.goto(`${url}?instrument=reed-organ&port=9&air=1400&view=inspect`);
    await expect(ui.getByRole('alert')).toContainText('verify this instrument');
    await expect(ui.locator('[data-port]')).toHaveCount(0);
    await ui.getByRole('button', { name: 'Switch to Spanish' }).tap();
    await ui.getByRole('button', { name: 'Reintentar' }).tap();
    await expect(ui.locator('.stage .primary')).toBeVisible({ timeout: 15000 });
    await expect(ui.getByRole('alert')).toHaveCount(0);
    const params = new URL(page.url()).searchParams;
    expect(params.get('port')).toBe('9');
    expect(params.get('air')).toBe('1400');
    expect(params.get('view')).toBe('inspect');
    expect(params.get('lang')).toBe('es');
    await ui.locator('summary').tap();
    await expect(ui.getByRole('link', { name: 'Vibes Lab' })).toHaveAttribute(
      'href',
      'https://vibes-lab.madfam.io/?port=9&air=1400#reed-organ',
    );
    await expect(ui.locator('a[href^="https://app.yantra4d.com/projects"]')).toHaveAttribute(
      'href',
      'https://app.yantra4d.com/projects?instrument=reed-organ&port=9',
    );
  });

  test('a broken graph does not play and a retry fetches the real content', async ({ page }) => {
    await page.route(
      '**/instruments/programs/*',
      (route) => route.fulfill({ body: '{}', contentType: 'application/octet-stream' }),
      { times: 1 },
    );
    await page.goto(url);
    const ui = room(page);
    await expect(ui.getByRole('alert')).toContainText('verify this instrument');
    await expect(ui.locator('[data-port]')).toHaveCount(0);
    await ui.getByRole('button', { name: 'Retry' }).tap();
    await expect(ui.getByRole('button', { name: 'Pluck E4' })).toBeVisible();
    await expect(ui.getByRole('alert')).toHaveCount(0);
  });
});
