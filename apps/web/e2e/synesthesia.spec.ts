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
  return { frames: (bytes.length - 44) / 6, pcm: bytes.subarray(44) };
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
  await expect(cad).toHaveAttribute(
    'href',
    'https://app.yantra4d.com/projects?instrument=classical-guitar&port=0&effort=75',
  );
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=0&effort=75#classical-guitar');
  const { frames: n } = await save(page, /Save gesture/, 48000);
  expect(n).toBe(Number(await at.getAttribute('max')) + 1);
  await button('Render at 24-bit').click();
  await expect(ui.getByRole('link', { name: /Save WAV/ })).toBeVisible({ timeout: 15000 });
  expect((await save(page, /Save WAV/, 96000)).frames).toBe(2 * n);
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
  await expect(cad).toHaveAttribute(
    'href',
    'https://app.yantra4d.com/projects?instrument=classical-guitar&port=1&effort=75',
  );
  await ui.getByLabel('Recent gestures').selectOption('1');
  await expect.poll(() => new URL(page.url()).searchParams.get('port')).toBe('0');
  await expect(cad).toHaveAttribute(
    'href',
    'https://app.yantra4d.com/projects?instrument=classical-guitar&port=0&effort=75',
  );
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=0&effort=75#classical-guitar');
  await expect(ui.getByText('329.63 Hz', { exact: true })).toBeVisible();
  expect(requests.filter((u) => /\.(wav|mp3|ogg|flac|m4a|aac)(\?|$)/i.test(u))).toEqual([]);
  expect(errors).toEqual([]);
});

test('dragging a pen uses pressure at the new key for the saved gesture', async ({ page }) => {
  await visit(page, '?instrument=classical-guitar&port=0&effort=95');
  const ui = room(page);
  // Preserve native pointer capture and hit testing. Supply the pressure
  // reported by a pen at first contact and as it crosses the next key.
  await page.evaluate(() => {
    const pen = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || !event.buttons) return;
      Object.defineProperties(event, {
        pointerType: { value: 'pen' },
        pressure: { value: event.type === 'pointerdown' ? 0.5 : 0.25 },
      });
    };
    window.addEventListener('pointerdown', pen, true);
    window.addEventListener('pointermove', pen, true);
  });
  const first = ui.locator('[data-port="0"]');
  const second = ui.locator('[data-port="1"]');
  await first.hover();
  const target = await second.boundingBox();
  if (!target) throw new Error('The next fret is missing');
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.up();
  await freeze(page);
  await ui.locator('summary').click();
  await expect(ui.getByRole('link', { name: 'Vibes Lab' })).toHaveAttribute(
    'href',
    'https://vibes-lab.madfam.io/?port=1&effort=31#classical-guitar',
  );
});

test('a fast change on a wind instrument replaces the pending release on both audio gains', async ({ page }) => {
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    const cancel = AudioParam.prototype.cancelScheduledValues;
    const cuts: number[] = [];
    let first = true;
    Object.defineProperty(window, 'cuts', { value: cuts });
    AudioParam.prototype.cancelScheduledValues = function (at) {
      cuts.push(at);
      return cancel.call(this, at);
    };
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      if (!first || !this.buffer || this.buffer.length < 1000) return;
      first = false;
      // Trigger the transition at the first scheduled attack, even when
      // bringing up the worker or resuming the device took a long time.
      queueMicrotask(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', code: 'KeyA' }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS' }));
      });
    };
  });
  await page.goto(url + '?instrument=oboe&port=0&air=530');
  const ui = room(page);
  await expect(ui.locator('[data-port="0"]')).toBeEnabled({ timeout: 15000 });
  await page.keyboard.down('a');
  await expect(ui.locator('[data-port="1"]')).toHaveClass(/chosen/);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'cuts').length)).toBe(2);
  const cuts = await page.evaluate(() => Reflect.get(window, 'cuts'));
  expect(cuts[0]).toBe(cuts[1]);
  await page.keyboard.up('a');
  const track = await freeze(page);
  await page.keyboard.up('s');
  await ui.getByLabel('Recent gestures').selectOption('1');
  await expect.poll(() => new URL(page.url()).searchParams.get('port')).toBe('0');
  const frames = Number(await track.getAttribute('max')) + 1;
  expect(frames).toBeGreaterThanOrEqual(Math.floor((0.042 + 1.8 * 0.043) * 48000));
  expect(frames).toBeLessThan(0.17 * 48000);
  await ui.locator('summary').click();
  const captured = await save(page, /Save gesture/, 48000);
  await ui.getByLabel('Render sample rate').selectOption({ label: '48 kHz' });
  await ui.getByRole('button', { name: 'Render at 24-bit' }).click();
  const printed = await save(page, /Save WAV/, 48000);
  expect(printed.pcm.equals(captured.pcm)).toBe(true);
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
  const raised = 'https://vibes-lab.madfam.io/?port=12&air=1400&effort=75#reed-organ';
  await expect(measured).toHaveText('1400 ms');
  await expect(lab).toHaveAttribute('href', raised);
  await button('Go live').click();
  await ui.locator('.again').click();
  await freeze(page);
  await expect(measured).toHaveText('0 ms');
  await expect(lab).toHaveAttribute('href', 'https://vibes-lab.madfam.io/?port=12&effort=75#reed-organ');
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

  test('a slow background worker cannot block a selected bar or a freeze', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { value: 3 });
      let scheduled = 0;
      Worker.prototype.postMessage = new Proxy(Worker.prototype.postMessage, {
        apply(send, receiver, args) {
          if (args[0]?.type === 'load' && args[0].preview && scheduled++ > 0) {
            document.body.dataset.waitingForAttack = 'true';
            return;
          }
          return Reflect.apply(send, receiver, args);
        },
      });
    });
    await page.goto(`${url}?instrument=xylophone&view=inspect`);
    await expect(page.locator('body')).toHaveAttribute('data-waiting-for-attack', 'true');
    await room(page).locator('.stage .primary').tap();
    await freeze(page);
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
      'https://vibes-lab.madfam.io/?port=9&air=1400&effort=75#reed-organ',
    );
    await expect(ui.locator('a[href^="https://app.yantra4d.com/projects"]')).toHaveAttribute(
      'href',
      'https://app.yantra4d.com/projects?instrument=reed-organ&port=9&air=1400&effort=75',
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

test('the next action follows technique and tuning without relabelling the capture', async ({ page }) => {
  const ui = room(page);
  await page.goto(url + '?instrument=violin&port=3&technique=pizzicato&signal=clean');
  const button = ui.locator('.stage .primary');
  await expect(button).toHaveText(/^Pluck /);
  const first = await button.innerText();
  await ui.getByRole('button', { name: 'Shape sound' }).click();
  await ui.getByLabel('Technique').selectOption('main');
  await expect(button).toHaveText(first.replace('Pluck', 'Bow'));
  await ui.getByRole('slider', { name: /Tuning/ }).press('Home');
  await expect(button).not.toHaveText(first.replace('Pluck', 'Bow'));
  await ui.getByRole('slider', { name: /Tuning/ }).press('End');
  await expect(button).not.toHaveText(first.replace('Pluck', 'Bow'));
});

test('requested points and amp settings remain distinct from the audible result', async ({ page }) => {
  const ui = room(page);
  await page.goto(url + '?instrument=bell&port=0&contact=2&hardness=0&effort=62&view=inspect');
  await ui.getByRole('button', { name: 'Shape sound' }).click();
  await expect(ui.getByText('Grip limits the strike to 9.37%.')).toBeVisible();
  await ui.getByRole('button', { name: 'Shape sound' }).click();
  await ui.locator('.stage .primary').click();
  await freeze(page);
  await expect(ui.getByText('Flattened profile · contact at 9.4%')).toBeVisible();
  await ui.locator('summary').click();
  await expect(ui.locator('dt').filter({ hasText: 'Primary contact' }).locator('+dd')).toHaveText('9.37%');
  await expect(ui.getByRole('link', { name: 'Vibes Lab' })).toHaveAttribute('href', /contact=2(?:&|#)/);
  await page.goto(url + '?instrument=electric-guitar&port=22&signal=clean&fit=1&view=inspect');
  await ui.locator('summary').click();
  await expect(ui.locator('dt').filter({ hasText: 'Signal path' }).locator('+dd')).toContainText('Raise calibration');
  await expect(ui.getByRole('link', { name: 'Vibes Lab' })).toHaveAttribute('href', /signal=clean/);
});

test('a stopped course keeps its real stroke through inspection, history and both return links', async ({ page }) => {
  const ui = room(page);
  const button = (name: string) => ui.getByRole('button', { name, exact: true });
  await page.goto(
    `${url}?instrument=mandolin&port=7&effort=37&contact=67&hardness=24&shift=-18.476532&stroke=reverse&view=inspect`,
  );
  await expect(ui.locator('.stage .primary')).toBeVisible({ timeout: 15000 });
  await ui.locator('.stage .primary').click();
  await freeze(page);
  await button('Shape sound').click();
  const stroke = ui.getByLabel('Course stroke');
  await expect(stroke).toHaveValue('reverse');
  await expect(ui.getByRole('slider', { name: 'Contact' })).toHaveValue('0.67');
  await expect(ui.getByRole('slider', { name: 'Hardness' })).toHaveValue('0.24');
  await stroke.selectOption('forward');
  await button('Shape sound').click();
  await ui.locator('summary').click();
  const travel = ui.locator('dt').filter({ hasText: 'String arrivals' }).locator('+dd');
  await expect(travel).toHaveText('0 · 2.963 ms');
  // Even after the controls change, a fresh render must reproduce both
  // channels of the original 750 ms attack, including the fractional delay.
  const captured = await save(page, /Save gesture/, 48000);
  await ui.getByLabel('Render sample rate').selectOption({ label: '48 kHz' });
  await button('Render at 24-bit').click();
  await expect(ui.getByRole('link', { name: /Save WAV/ })).toBeVisible({ timeout: 15000 });
  const rendered = await save(page, /Save WAV/, 48000);
  expect(rendered.frames).toBe(captured.frames);
  const opening = 36000 * 6;
  expect(rendered.pcm.subarray(0, opening).equals(captured.pcm.subarray(0, opening))).toBe(true);
  const lab = ui.getByRole('link', { name: 'Vibes Lab' });
  const cad = ui.getByRole('link', { name: 'Inspect parts in Yantra4D' });
  for (const link of [lab, cad]) {
    const params = new URL((await link.getAttribute('href')) ?? '').searchParams;
    expect(Object.fromEntries(params)).toMatchObject({
      port: '7',
      effort: '37',
      contact: '67',
      hardness: '24',
      shift: '-18.476532',
      stroke: 'reverse',
    });
  }
  await button('Go live').click();
  await ui.locator('.again').click();
  // Freeze was already available for the previous take. The replay button
  // disappears at the onset of this new, independently rendered stroke.
  await expect(ui.locator('.again')).toBeHidden();
  await freeze(page);
  await expect(lab).toHaveAttribute('href', /stroke=forward/);
  await ui.getByLabel('Recent gestures').selectOption('1');
  await expect(cad).toHaveAttribute('href', /stroke=reverse/);
  await expect(lab).toHaveAttribute('href', /stroke=reverse/);
});
