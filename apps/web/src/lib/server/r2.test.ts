import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({
  env: {
    R2_ENDPOINT: 'https://storage.example.test',
    R2_ACCESS_KEY_ID: 'test',
    R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'test-bucket',
  },
}));

describe('signed upload URLs', () => {
  it('carry no checksum, since the browser sends bytes the server has not seen', async () => {
    const { getUploadUrl } = await import('./r2.js');
    const url = new URL(await getUploadUrl('tracks/a/original/song.mp3', 'audio/mpeg'));

    expect(url.href).toContain('tracks/a/original/song.mp3');
    expect([...url.searchParams.keys()].filter((name) => /checksum/i.test(name))).toEqual([]);
  });
});
