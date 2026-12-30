import { type Command, PerformanceStream } from './stream.js';

// Web Audio globals are outside lib.dom's Window scope.
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processorClass: typeof AudioWorkletProcessor): void;

class GuitarProcessor extends AudioWorkletProcessor {
  private readonly stream = new PerformanceStream(sampleRate);
  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<Command>) => this.stream.send(event.data);
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const [left, right] = outputs[0];
    this.stream.render(left, right, currentFrame);
    return !this.stream.closed;
  }
}
registerProcessor('nuit-classical-650', GuitarProcessor);
