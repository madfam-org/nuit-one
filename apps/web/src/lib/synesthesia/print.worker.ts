import { airHold, held } from './air.js';
import type { Program, Settings } from './contract.js';
import { getPlayer } from './load.js';

export interface Print {
  program: Program;
  root: string;
  port: number;
  settings: Settings;
  sourceRate: number;
  frames: number;
  released: number;
  fall: number;
  seconds: number;
  rate: number;
}

self.onmessage = async ({ data }: MessageEvent<Print>) => {
  try {
    const api = await getPlayer(data.root);
    const { rate, sourceRate } = data;
    const voice = api.prepare(data.program, data.port, { ...data.settings, rate, seconds: data.seconds, live: false });
    const renderer = new api.Renderer(voice);
    const n = Math.min(voice.c.frames, Math.round((data.frames * rate) / sourceRate));
    const channels = [new Float32Array(n), new Float32Array(n)] as const;
    const release = (data.released * rate) / sourceRate;
    const hold = airHold(voice.c, data.released / sourceRate);
    const tau = (data.fall * rate) / sourceRate / Math.log(1000);
    for (let offset = 0; offset < n; ) {
      const [a, b] = renderer.read(Math.min(12288, n - offset));
      if (!a.length) throw new RangeError('Empty block');
      for (let j = 0; j < a.length; j++) {
        const i = offset + j;
        const fade = i <= release ? 1 : tau > 0 ? Math.exp((release - i) / tau) : 0;
        const factor = hold ? fade * held(hold, (i - release) / rate) : fade;
        channels[0][i] = a[j] * factor;
        channels[1][i] = b[j] * factor;
      }
      offset += a.length;
      self.postMessage({ progress: offset / n });
    }
    const file = api.wav([channels[0], channels[1]], rate);
    self.postMessage({ file, partials: voice.waves.length }, { transfer: [file.buffer] });
  } catch {
    self.postMessage({ error: true });
  }
};
