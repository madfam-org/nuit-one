import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { TEST_TWIN } from './fixtures.js';
import { loadTwinPack, TwinPackError } from './pack.js';

const MODEL = new TextEncoder().encode('a model').buffer as ArrayBuffer;
const MODEL_SHA = createHash('sha256').update(new Uint8Array(MODEL)).digest('hex');
const DATA_URL = '/twins/test-neck/defaults/test-neck.defaults.twin.json';

function server(files: Record<string, unknown>) {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    const body = files[url];
    return {
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      json: async () => body,
      arrayBuffer: async () => body as ArrayBuffer,
    };
  };
  return { fetch, asked };
}

const twin = { ...TEST_TWIN, model: { file: 'test-neck.defaults.glb', sha256: MODEL_SHA } };
const modelUrl = '/twins/test-neck/defaults/test-neck.defaults.glb';

describe('loadTwinPack', () => {
  it('loads the data file and the model it names, from beside it', async () => {
    const { fetch, asked } = server({ [DATA_URL]: twin, [modelUrl]: MODEL });
    const pack = await loadTwinPack(DATA_URL, { fetch });
    expect(asked).toEqual([DATA_URL, modelUrl]);
    expect(pack.twin.slug).toBe('test-neck');
    expect(pack.model).toBe(MODEL);
  });

  it('refuses a model that is not the one the twin was built with', async () => {
    const other = new TextEncoder().encode('another model').buffer as ArrayBuffer;
    const { fetch } = server({ [DATA_URL]: twin, [modelUrl]: other });
    await expect(loadTwinPack(DATA_URL, { fetch })).rejects.toThrow('not the one the twin was built with');
  });

  it('refuses a file that is not the data of a twin pack', async () => {
    const { fetch } = server({ [DATA_URL]: { contract: 'something-else' } });
    await expect(loadTwinPack(DATA_URL, { fetch })).rejects.toBeInstanceOf(TwinPackError);
  });

  it.each([
    '../other.glb',
    'https://elsewhere.example/model.glb',
    '/model.glb',
    '',
  ])('refuses a model named as a path or an address: %s', async (file) => {
    const { fetch, asked } = server({ [DATA_URL]: { ...twin, model: { file, sha256: MODEL_SHA } } });
    await expect(loadTwinPack(DATA_URL, { fetch })).rejects.toThrow('not a file beside it');
    expect(asked).toEqual([DATA_URL]);
  });

  it('says so when a file is missing', async () => {
    await expect(loadTwinPack(DATA_URL, { fetch: server({}).fetch })).rejects.toThrow('answered 404');
    await expect(loadTwinPack(DATA_URL, { fetch: server({ [DATA_URL]: twin }).fetch })).rejects.toThrow(
      "the twin's model answered 404",
    );
  });
});
