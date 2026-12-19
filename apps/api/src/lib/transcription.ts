import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteEvent } from '@nuit-one/shared';
import type { StepHooks } from './jobs/types.js';
import { runProcess } from './run-process.js';
import { downloadFile } from './storage.js';

/** Parse Basic Pitch 0.4+ note-events CSV (start_time_s,end_time_s,pitch_midi,velocity,...) */
export function parseNoteEventsCsv(csvContent: string): NoteEvent[] {
  const lines = csvContent.trim().split('\n');
  const notes: NoteEvent[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]?.split(',');
    if (!cols || cols.length < 4) continue;

    // biome-ignore lint/style/noNonNullAssertion: length check above guarantees these exist
    const startTime = parseFloat(cols[0]!);
    // biome-ignore lint/style/noNonNullAssertion: length check above guarantees these exist
    const endTime = parseFloat(cols[1]!);

    notes.push({
      startTime,
      duration: endTime - startTime,
      // biome-ignore lint/style/noNonNullAssertion: length check above guarantees these exist
      pitch: Math.round(parseFloat(cols[2]!)),
      // biome-ignore lint/style/noNonNullAssertion: length check above guarantees these exist
      velocity: Math.round(parseFloat(cols[3]!)),
    });
  }
  return notes;
}

/** Transcribe one stored stem with Basic Pitch. */
export async function runTranscription(r2Key: string, hooks: StepHooks = {}): Promise<NoteEvent[]> {
  const { signal, report } = hooks;
  const workDir = await mkdtemp(join(tmpdir(), 'nuit-pitch-'));
  const inputPath = join(workDir, 'input.wav');
  const outputDir = join(workDir, 'output');

  try {
    report?.('downloading', 0);
    await downloadFile(r2Key, inputPath, signal);

    // basic-pitch requires the output directory to exist
    await mkdir(outputDir, { recursive: true });

    report?.('processing', 0.2);
    await runProcess('basic-pitch', ['--save-note-events', outputDir, inputPath], { signal });

    // Basic Pitch 0.4+ outputs: start_time_s,end_time_s,pitch_midi,velocity,pitch_bend...
    const csvPath = join(outputDir, 'input_basic_pitch.csv');
    return parseNoteEventsCsv(await readFile(csvPath, 'utf-8'));
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
