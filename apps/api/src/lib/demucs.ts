import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StepHooks } from './jobs/types.js';
import { runProcess } from './run-process.js';
import { downloadFile, uploadFile } from './storage.js';

export type DemucsStemType = 'vocals' | 'drums' | 'bass' | 'other';

export interface StemResult {
  stemType: DemucsStemType;
  r2Key: string;
  fileSizeBytes: number;
}

/** The last percentage in a chunk of Demucs's progress bar. */
export function parseDemucsPercent(text: string): number | null {
  const last = [...text.matchAll(/(\d{1,3})%/g)].at(-1);
  return last ? Math.min(Number(last[1]), 100) : null;
}

/** Separate a stored track into four stems and store them under `<keyPrefix>/stems/`. */
export async function runDemucs(r2Key: string, keyPrefix: string, hooks: StepHooks = {}): Promise<StemResult[]> {
  const { signal, report } = hooks;
  const workDir = await mkdtemp(join(tmpdir(), 'nuit-demucs-'));
  const inputPath = join(workDir, 'input.wav');
  const outputDir = join(workDir, 'output');

  try {
    report?.('downloading', 0);
    await downloadFile(r2Key, inputPath, signal);

    // 4-stem separation (vocals, drums, bass, other)
    report?.('processing', 0.1);
    await runProcess('demucs', ['-n', 'htdemucs', '-o', outputDir, inputPath], {
      signal,
      onStderr: (text) => {
        const percent = parseDemucsPercent(text);
        if (percent !== null) report?.('processing', 0.1 + (percent / 100) * 0.75);
      },
    });

    // Find output stems
    // Demucs 4-stem outputs to: outputDir/htdemucs/<track_name>/{vocals,drums,bass,other}.wav
    const modelDir = join(outputDir, 'htdemucs');
    const trackDirs = await readdir(modelDir);
    const stemDir = join(modelDir, trackDirs[0]!);
    const stemFiles = await readdir(stemDir);

    const VALID_STEMS: Set<string> = new Set(['vocals', 'drums', 'bass', 'other']);

    report?.('uploading', 0.85);
    const results: StemResult[] = [];

    for (const file of stemFiles) {
      signal?.throwIfAborted();
      if (!file.endsWith('.wav')) continue;
      const stemName = file.replace('.wav', '');
      if (!VALID_STEMS.has(stemName)) continue;
      const stemType = stemName as DemucsStemType;
      const filePath = join(stemDir, file);
      const r2StemKey = `${keyPrefix}/stems/${stemType}.wav`;

      await uploadFile(r2StemKey, filePath, 'audio/wav', signal);
      const fileInfo = await stat(filePath);

      results.push({
        stemType,
        r2Key: r2StemKey,
        fileSizeBytes: fileInfo.size,
      });
    }

    return results;
  } finally {
    // Clean up temp directory
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
