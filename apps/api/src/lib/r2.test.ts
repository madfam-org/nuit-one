import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** What the client really puts on the wire, read by a server standing in for R2. */
describe('requests to R2', () => {
  const seen: Array<{ method?: string; url?: string; headers: IncomingHttpHeaders; body: string }> = [];
  let server: Server;
  let dir: string;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
      res.end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    vi.stubEnv('R2_ENDPOINT', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv('R2_ACCESS_KEY_ID', 'test');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', 'test');
    vi.stubEnv('R2_BUCKET_NAME', 'test-bucket');
    dir = await mkdtemp(join(tmpdir(), 'nuit-r2-'));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('sends a file as it is, with its length and without the checksums R2 does not implement', async () => {
    const { uploadToR2 } = await import('./r2.js');
    const file = join(dir, 'stem.wav');
    await writeFile(file, 'stem bytes');

    await uploadToR2('tracks/a/stems/bass.wav', file, 'audio/wav');

    expect(seen).toHaveLength(1);
    const [request] = seen;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toContain('tracks/a/stems/bass.wav');
    expect(request?.body).toBe('stem bytes');
    expect(request?.headers['content-length']).toBe('10');
    expect(request?.headers['content-encoding']).toBeUndefined();
    expect(Object.keys(request?.headers ?? {}).filter((name) => /checksum|trailer/.test(name))).toEqual([]);
  });
});
