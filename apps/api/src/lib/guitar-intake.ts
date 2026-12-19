import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StepHooks } from './jobs/types.js';
import { runProcess } from './run-process.js';
import { uploadFile } from './storage.js';

/**
 * Guitar intake: runs the `nuit-transcribe` engine (apps/transcriber) on a source URL or media
 * file and stores its outputs next to the track's content.
 *
 * The engine runs in the worker and is optional per deployment. `NUIT_TRANSCRIBER_BIN` names the
 * executable (default: `nuit-transcribe` on PATH). Where intake is not offered, the endpoint answers
 * 503 rather than queueing a job nobody can run.
 */

export const GUITAR_OUTPUTS = [
  { file: 'performance.json', contentType: 'application/json' },
  { file: 'performance.musicxml', contentType: 'application/vnd.recordare.musicxml+xml' },
  { file: 'performance.mid', contentType: 'audio/midi' },
  { file: 'chart.json', contentType: 'application/json' },
] as const;

export function transcriberBin(): string {
  return process.env.NUIT_TRANSCRIBER_BIN || 'nuit-transcribe';
}

let engineOnPath: Promise<boolean> | null = null;

/**
 * Whether this deployment offers guitar intake. `NUIT_TRANSCRIBER_BIN` is the switch: setting it on
 * the API says the workers have the engine. Without it, intake is offered only where the engine runs
 * on this very machine (checked once per process with `--version`), which is a developer's set-up.
 */
export function guitarIntakeAvailable(): Promise<boolean> {
  if (process.env.NUIT_TRANSCRIBER_BIN) return Promise.resolve(true);
  engineOnPath ??= runProcess(transcriberBin(), ['--version'], { signal: AbortSignal.timeout(15_000) }).then(
    () => true,
    () => false,
  );
  return engineOnPath;
}

/** Test hook: forget the cached availability check. */
export function resetGuitarIntakeAvailability(): void {
  engineOnPath = null;
}

/** Storage prefix for a track's guitar outputs: next to imported content, else under the track. */
export function guitarPrefix(trackId: string, contentSourceId: string | null | undefined): string {
  return contentSourceId ? `content/${contentSourceId}/guitar` : `tracks/${trackId}/guitar`;
}

export interface ProgressLine {
  stage: string;
  progress: number;
  error?: string;
}

/** Parse one line of `--progress json` output; non-JSON lines are ignored. */
export function parseProgressLine(line: string): ProgressLine | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const value = JSON.parse(trimmed) as Partial<ProgressLine>;
    if (typeof value.stage !== 'string' || typeof value.progress !== 'number') return null;
    return { stage: value.stage, progress: value.progress, error: value.error };
  } catch {
    return null;
  }
}

export async function runGuitarIntake(source: string, prefix: string, hooks: StepHooks = {}): Promise<string[]> {
  const { signal, report } = hooks;
  const outDir = await mkdtemp(join(tmpdir(), 'nuit-guitar-'));
  // Downloads are dropped with the job unless a cache directory is configured.
  const cacheDir = process.env.NUIT_INTAKE_CACHE || join(outDir, 'cache');
  try {
    report?.('processing', 0.05);
    let buffer = '';
    let failure: string | undefined;
    const readLine = (line: string) => {
      const parsed = parseProgressLine(line);
      if (!parsed) return;
      if (parsed.stage === 'error') failure = parsed.error ?? 'guitar intake failed';
      else report?.('processing', 0.05 + parsed.progress * 0.85);
    };
    const args = ['--out', outDir, '--cache', cacheDir, '--progress', 'json', '--', source];
    try {
      await runProcess(transcriberBin(), args, {
        signal,
        onStdout: (text) => {
          const lines = (buffer + text).split('\n');
          buffer = lines.pop() ?? '';
          lines.forEach(readLine);
        },
      });
    } catch (err) {
      readLine(buffer);
      // The engine's own explanation beats its exit code, but a stopped job stays a stopped job.
      throw failure && !signal?.aborted ? new Error(failure) : err;
    }

    report?.('uploading', 0.92);
    const keys: string[] = [];
    for (const { file, contentType } of GUITAR_OUTPUTS) {
      const path = join(outDir, file);
      const exists = await stat(path).then(
        () => true,
        () => false,
      );
      if (!exists) continue;
      const key = `${prefix}/${file}`;
      await uploadFile(key, path, contentType, signal);
      keys.push(key);
    }
    if (!keys.includes(`${prefix}/performance.json`)) {
      throw new Error('guitar intake produced no performance document');
    }
    return keys;
  } finally {
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Read a stored performance document; null when the track has none yet. */
export async function readPerformance(
  prefix: string,
  download: (key: string, dest: string) => Promise<void>,
): Promise<unknown | null> {
  const dir = await mkdtemp(join(tmpdir(), 'nuit-guitar-read-'));
  const dest = join(dir, 'performance.json');
  try {
    await download(`${prefix}/performance.json`, dest);
    return JSON.parse(await readFile(dest, 'utf-8')) as unknown;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
