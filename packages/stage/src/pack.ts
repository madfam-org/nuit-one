/**
 * Loading a twin pack from the page's own origin: the data file, then the model it names, which is
 * refused when its sha256 is not the one the data file states.
 */

import { isTwinData, type TwinData } from './twin.js';

export interface TwinPack {
  readonly twin: TwinData;
  /** The model, a binary glTF file. */
  readonly model: ArrayBuffer;
}

export class TwinPackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TwinPackError';
  }
}

interface Fetched {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface PackLoaderOptions {
  readonly fetch?: (url: string) => Promise<Fetched>;
  /** Digests the model. Defaults to the platform's SHA-256. */
  readonly sha256?: (data: ArrayBuffer) => Promise<string>;
}

async function platformSha256(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Loads the pack whose data file is at `dataUrl`. The model is the file the data names, beside it.
 */
export async function loadTwinPack(dataUrl: string, options: PackLoaderOptions = {}): Promise<TwinPack> {
  const get = options.fetch ?? ((url: string) => fetch(url));
  const digest = options.sha256 ?? platformSha256;

  const dataResponse = await get(dataUrl);
  if (!dataResponse.ok) throw new TwinPackError(`the twin's data file answered ${dataResponse.status}`);
  const twin: unknown = await dataResponse.json();
  if (!isTwinData(twin)) throw new TwinPackError('the file is not the data of a twin pack');

  // The model is a file beside the data file, never a path or an address of its own.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(twin.model.file)) {
    throw new TwinPackError('the twin names a model that is not a file beside it');
  }
  const modelUrl = dataUrl.slice(0, dataUrl.lastIndexOf('/') + 1) + twin.model.file;
  const modelResponse = await get(modelUrl);
  if (!modelResponse.ok) throw new TwinPackError(`the twin's model answered ${modelResponse.status}`);
  const model = await modelResponse.arrayBuffer();
  if ((await digest(model)) !== twin.model.sha256) {
    throw new TwinPackError('the model is not the one the twin was built with');
  }
  return { twin, model };
}
