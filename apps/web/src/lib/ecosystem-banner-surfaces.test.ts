// Guards the standing rule on the MADFAM ecosystem banner (2026-12-06): it never
// renders inside the app (the signed-in screens, sign-in, the audience screen);
// only on the landing page.
//
// Since owner ruling CS-3 (2026-12-06, RFC 0079) no route file mounts it at all:
// the full ticker came off the landing page too, until a single-offer placement
// is ruled. The pinned list below is therefore empty.
//
// The guard fails when:
//   - a route file other than the pinned landing page mounts it (changing
//     that is two edits, so it cannot happen by accident);
//   - any layout mounts it (a layout wraps app pages);
//   - a pinned page is an app surface;
//   - the component is imported outside src/routes.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUTES = path.join(SRC, 'routes');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const rel = (base: string, file: string) => path.relative(base, file).split(path.sep).join('/');
const read = (file: string) => readFileSync(file, 'utf8');
const mountsBanner = (file: string) => /\bEcosystemBanner\b/.test(read(file));

/** URL path of a route file. Groups `(name)` are not part of the URL. */
function routeOf(routeFile: string): string {
  const segments = rel(ROUTES, path.dirname(routeFile))
    .split('/')
    .filter((segment) => segment && !/^\(.*\)$/.test(segment));
  return `/${segments.join('/')}`;
}

// The only route files that may mount the banner: none since CS-3. Changing this
// list is a product decision (an owner-ruled single-offer placement), not a
// refactor.
const PINNED_BANNER_PAGES: readonly string[] = [];

// Segments that mark an app surface. None may ever mount the banner.
const APP_SURFACE =
  /(^|\/)(auth|login|signin|sign-in|signup|sign-up|register|onboarding|dashboard|discover|library|perform|practice|projects|setlist|settings|studio|tracks|audience|account|admin|billing)(\/|$)/i;

describe('ecosystem banner surfaces', () => {
  it('reads the route tree (a guard that read nothing must not pass)', () => {
    const pages = walk(ROUTES).filter((file) => file.endsWith('+page.svelte'));
    expect(pages.length).toBeGreaterThanOrEqual(20);
    const routes = pages.map(routeOf);
    for (const expected of ['/', '/auth/login', '/dashboard', '/settings']) {
      expect(routes).toContain(expected);
    }
  });

  it('is mounted by the pinned pages (none since CS-3) and by no other route file', () => {
    const mounting = walk(ROUTES)
      .filter((file) => /\.(svelte|ts|js)$/.test(file))
      .filter(mountsBanner)
      .map((file) => rel(ROUTES, file))
      .sort();
    expect(mounting).toEqual(PINNED_BANNER_PAGES);
  });

  it('is mounted by no layout, the root layout included', () => {
    const layouts = walk(ROUTES).filter((file) => /\+layout\.(svelte|ts|js)$/.test(file));
    expect(layouts.map((file) => rel(ROUTES, file))).toContain('+layout.svelte');
    for (const layout of layouts) {
      expect(mountsBanner(layout), rel(ROUTES, layout)).toBe(false);
    }
  });

  it('pins only landing pages, never an app surface', () => {
    for (const page of PINNED_BANNER_PAGES) {
      expect(routeOf(path.join(ROUTES, page))).not.toMatch(APP_SURFACE);
    }
  });

  it('is imported only from route files', () => {
    const outside = walk(SRC)
      .filter((file) => !file.startsWith(ROUTES + path.sep))
      .filter((file) => /\.(svelte|ts|js)$/.test(file))
      .filter((file) => !file.endsWith(`${path.sep}EcosystemBanner.svelte`))
      .filter((file) => !file.endsWith('.test.ts'))
      .filter((file) => /components\/EcosystemBanner\.svelte/.test(read(file)))
      .map((file) => rel(SRC, file));
    expect(outside).toEqual([]);
  });
});
