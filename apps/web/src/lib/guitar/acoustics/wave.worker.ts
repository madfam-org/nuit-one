/** File rendering stays off both the UI thread and the live audio thread. */
import type { Instrument } from './instrument.js';
import { measureTaps } from './measure.js';
import { renderTake, waveFile } from './render.js';
import type { Performance } from './score.js';

interface Job {
  instrument: Instrument;
  score: Performance;
}
const worker = self as unknown as Pick<Worker, 'postMessage' | 'onmessage'>;

worker.onmessage = ({ data }: MessageEvent<Job | { measure: true; instrument: Instrument }>) => {
  if ('measure' in data) {
    worker.postMessage(measureTaps(data.instrument));
    return;
  }
  const { instrument, score } = data;
  const bytes = waveFile(renderTake(instrument, score.hits, score.taps));
  worker.postMessage(bytes, [bytes]);
};
