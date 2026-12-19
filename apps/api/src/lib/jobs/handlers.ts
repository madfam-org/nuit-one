import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import type { JobKind, Transaction } from '@nuit-one/db';
import { schema } from '@nuit-one/db';
import type { ChordEvent, NoteEvent } from '@nuit-one/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { ANALYSIS_VERSION, analyzeAudio, parseWav } from '../analysis.js';
import { runDemucs, type StemResult } from '../demucs.js';
import { runGuitarIntake } from '../guitar-intake.js';
import { extractMedia, type MediaResult } from '../media-extractor.js';
import { getOrCreateProject } from '../projects.js';
import { downloadFile, uploadFile } from '../storage.js';
import { runTranscription } from '../transcription.js';
import { type Job, setJobTrack } from './queue.js';
import { band, type JobContext, type JobHandler } from './types.js';

export interface JobPayloads {
  import: { url: string; contentSourceId: string };
  split: { trackId: string; r2Key: string };
  transcribe: { stemId: string; r2Key: string };
  analysis: { trackId: string; r2Key: string };
  guitar: { sourceUrl: string | null; r2Key: string | null; prefix: string };
}

function payloadOf<K extends JobKind>(job: Job, _kind: K): JobPayloads[K] {
  return job.payload as JobPayloads[K];
}

/** Separate an uploaded track into stems. */
const split: JobHandler = {
  async run({ job, signal, report }) {
    const { trackId, r2Key } = payloadOf(job, 'split');
    const stems = await runDemucs(r2Key, `tracks/${trackId}`, { signal, report });
    return {
      commit: async (tx) => {
        await tx.insert(schema.stems).values(stems.map((stem) => separatedStem(stem, trackId, job.userId)));
        await tx.update(schema.tracks).set({ status: 'ready' }).where(eq(schema.tracks.id, trackId));
      },
    };
  },
  async onFailed(tx, job) {
    const { trackId } = payloadOf(job, 'split');
    await tx.update(schema.tracks).set({ status: 'error' }).where(eq(schema.tracks.id, trackId));
  },
};

/** Transcribe one stem to notes. */
const transcribe: JobHandler = {
  async run({ job, signal, report }) {
    const { stemId, r2Key } = payloadOf(job, 'transcribe');
    const notes = await runTranscription(r2Key, { signal, report });
    return {
      result: { notes: notes.length },
      commit: async (tx) => {
        await tx.update(schema.stems).set({ midiData: notes }).where(eq(schema.stems.id, stemId));
      },
    };
  },
};

/** Difficulty from chord complexity and how fast the chords change. */
export function difficultyTier(chords: ChordEvent[]): 'easy' | 'medium' | 'hard' | 'expert' {
  const uniqueChords = new Set(chords.map((chord) => chord.label)).size;
  const averageDuration =
    chords.length > 0 ? chords.reduce((sum, chord) => sum + chord.duration, 0) / chords.length : 4;
  if (uniqueChords <= 3 && averageDuration > 2) return 'easy';
  if (uniqueChords <= 6 && averageDuration > 1) return 'medium';
  return uniqueChords <= 10 ? 'hard' : 'expert';
}

/** Chords, key and tempo of a stored track. */
const analysis: JobHandler = {
  async run({ job, signal, report }) {
    const { trackId, r2Key } = payloadOf(job, 'analysis');
    const workDir = await mkdtemp(join(tmpdir(), 'nuit-analysis-'));
    try {
      const inputPath = join(workDir, 'input.wav');
      report('downloading', 0.1);
      await downloadFile(r2Key, inputPath);
      report('processing', 0.3);
      const [samples, sampleRate] = parseWav(await readFile(inputPath));
      const found = await analyzeAudio(samples, sampleRate, signal);
      const values = {
        key: found.key,
        bpmDetected: found.bpm,
        chords: found.chords,
        difficultyTier: difficultyTier(found.chords),
        analysisVersion: ANALYSIS_VERSION,
      };
      return {
        commit: async (tx) => {
          const updated = await tx
            .update(schema.trackAnalysis)
            .set(values)
            .where(eq(schema.trackAnalysis.trackId, trackId))
            .returning({ id: schema.trackAnalysis.id });
          if (updated.length === 0) await tx.insert(schema.trackAnalysis).values({ trackId, ...values });
        },
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

/** Guitar performance document: string, fret, fingering and techniques. */
const guitar: JobHandler = {
  async run({ job, signal, report }) {
    const { sourceUrl, r2Key, prefix } = payloadOf(job, 'guitar');
    const workDir = await mkdtemp(join(tmpdir(), 'nuit-guitar-src-'));
    try {
      let source = sourceUrl;
      if (!source && r2Key) {
        // an uploaded file: fetch it locally (audio only; fingering then relies on audio)
        report('downloading', 0.02);
        source = join(workDir, `source${extname(r2Key) || '.wav'}`);
        await downloadFile(r2Key, source);
      }
      if (!source) throw new Error('Track has no media to transcribe');
      return { result: { keys: await runGuitarIntake(source, prefix, { signal, report }) } };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

/** Download a URL's audio, separate it and transcribe every stem. */
const importMedia: JobHandler = {
  async run(context) {
    const { db, job, signal, report } = context;
    const { url, contentSourceId } = payloadOf(job, 'import');
    const prefix = `content/${contentSourceId}`;

    report('downloading', 0.05);
    const media = await extractMedia(url, signal);
    try {
      const safeTitle = media.title.replace(/[/\\:*?"<>|]/g, '_').slice(0, 200);
      const r2Key = `${prefix}/original/${safeTitle}.wav`;
      const trackId = await recordImportedTrack(context, contentSourceId, media, `${safeTitle}.wav`);

      report('uploading', 0.2);
      await uploadFile(r2Key, media.filePath, 'audio/wav');
      await db.update(schema.tracks).set({ r2Key, status: 'processing' }).where(eq(schema.tracks.id, trackId));

      const stems = await runDemucs(r2Key, prefix, { signal, report: band(report, 0.22, 0.85) });

      const notes = new Map<string, NoteEvent[]>();
      for (const [index, stem] of stems.entries()) {
        const step = 0.12 / stems.length;
        const from = 0.85 + index * step;
        try {
          const hooks = { signal, report: band(report, from, from + step) };
          notes.set(stem.stemType, await runTranscription(stem.r2Key, hooks));
        } catch (err) {
          signal.throwIfAborted();
          console.warn(`Transcription failed for ${stem.stemType} stem (non-fatal):`, err);
        }
      }

      return {
        result: { trackId },
        commit: async (tx) => {
          // A re-import of expired or failed content replaces whatever stems it had.
          await tx.delete(schema.stems).where(eq(schema.stems.contentSourceId, contentSourceId));
          await tx.insert(schema.stems).values(
            stems.map((stem) => ({
              ...separatedStem(stem, trackId, job.userId),
              contentSourceId,
              midiData: notes.get(stem.stemType) ?? null,
            })),
          );
          await tx
            .update(schema.contentSources)
            .set({ status: 'ready' })
            .where(eq(schema.contentSources.id, contentSourceId));
          await tx.update(schema.tracks).set({ status: 'ready' }).where(waitingTracks(contentSourceId));
        },
      };
    } finally {
      await rm(dirname(media.filePath), { recursive: true, force: true }).catch(() => {});
    }
  },
  async onFailed(tx, job) {
    const { contentSourceId } = payloadOf(job, 'import');
    await tx
      .update(schema.contentSources)
      .set({ status: 'error' })
      .where(eq(schema.contentSources.id, contentSourceId));
    await tx.update(schema.tracks).set({ status: 'error' }).where(waitingTracks(contentSourceId));
  },
};

/** Tracks that play this content and were waiting for it. */
function waitingTracks(contentSourceId: string) {
  return and(
    eq(schema.tracks.contentSourceId, contentSourceId),
    inArray(schema.tracks.status, ['uploaded', 'processing']),
  );
}

function separatedStem(stem: StemResult, trackId: string, createdBy: string): typeof schema.stems.$inferInsert {
  return {
    trackId,
    stemType: stem.stemType,
    r2Key: stem.r2Key,
    fileSizeBytes: stem.fileSizeBytes,
    source: 'demucs',
    createdBy,
  };
}

/** The import's track. A repeated attempt finds the one the first attempt created. */
async function recordImportedTrack(
  { db, job }: JobContext,
  contentSourceId: string,
  media: MediaResult,
  originalFilename: string,
): Promise<string> {
  return db.transaction(async (tx: Transaction) => {
    await tx
      .update(schema.contentSources)
      .set({
        title: media.title,
        artist: media.artist,
        sourceType: media.sourceType,
        sourceId: media.sourceId,
        thumbnailUrl: media.thumbnailUrl,
        durationSeconds: media.durationSeconds,
      })
      .where(eq(schema.contentSources.id, contentSourceId));
    if (job.trackId) return job.trackId;

    const project = await getOrCreateProject(tx, job.workspaceId, job.userId);
    const [track] = await tx
      .insert(schema.tracks)
      .values({
        projectId: project.id,
        userId: job.userId,
        title: media.title,
        instrument: 'full_mix',
        status: 'uploaded',
        originalFilename,
        fileSizeBytes: media.fileSizeBytes,
        contentType: 'audio/wav',
        contentSourceId,
      })
      .returning({ id: schema.tracks.id });
    if (!track) throw new Error('The track was not created');
    if (!(await setJobTrack(tx, job, track.id))) throw new Error('Another worker holds this job');
    return track.id;
  });
}

export const jobHandlers: Record<JobKind, JobHandler> = { import: importMedia, split, transcribe, analysis, guitar };
