import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import type { JobKind, Transaction } from '@nuit-one/db';
import { schema } from '@nuit-one/db';
import type { ChordEvent, NoteEvent } from '@nuit-one/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { ANALYSIS_VERSION, analyzeAudio, parseWav } from '../analysis.js';
import { runDemucs, type StemResult } from '../demucs.js';
import { isConnectionFault, UserFacingError } from '../errors.js';
import { runGuitarIntake } from '../guitar-intake.js';
import { extractMedia, type MediaResult } from '../media-extractor.js';
import { getOrCreateProject } from '../projects.js';
import { downloadFile, uploadFile } from '../storage.js';
import { runTranscription } from '../transcription.js';
import { URL_IMPORT_OFF, urlImportEnabled } from '../url-import.js';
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

/** Separate an uploaded track into stems and transcribe every stem. */
const split: JobHandler = {
  failure: 'Processing failed',
  async run(context) {
    const { job, signal, report } = context;
    const { trackId, r2Key } = payloadOf(job, 'split');
    const stems = await runDemucs(r2Key, `tracks/${trackId}`, { signal, report: band(report, 0, 0.85) });
    const notes = await transcribeStems(stems, context, 0.85, 0.97);
    return {
      commit: async (tx) => {
        await tx.delete(schema.stems).where(and(eq(schema.stems.trackId, trackId), eq(schema.stems.source, 'demucs')));
        await tx.insert(schema.stems).values(
          stems.map((stem) => ({
            ...separatedStem(stem, trackId, job.userId),
            midiData: notes.get(stem.stemType) ?? null,
          })),
        );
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
  failure: 'Transcription failed',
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
  failure: 'Analysis failed',
  async run({ job, signal, report }) {
    const { trackId, r2Key } = payloadOf(job, 'analysis');
    const workDir = await mkdtemp(join(tmpdir(), 'nuit-analysis-'));
    try {
      const inputPath = join(workDir, 'input.wav');
      report('downloading', 0.1);
      await downloadFile(r2Key, inputPath, signal);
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
  failure: 'Guitar intake failed',
  async run({ job, signal, report }) {
    const { sourceUrl, r2Key, prefix } = payloadOf(job, 'guitar');
    const workDir = await mkdtemp(join(tmpdir(), 'nuit-guitar-src-'));
    try {
      // A job queued while links were on does not outlive the switch.
      let source = urlImportEnabled() ? sourceUrl : null;
      if (!source && r2Key) {
        // an uploaded file: fetch it locally (audio only; fingering then relies on audio)
        report('downloading', 0.02);
        source = join(workDir, `source${extname(r2Key) || '.wav'}`);
        await downloadFile(r2Key, source, signal);
      }
      if (!source) throw new UserFacingError('Track has no media to transcribe');
      return { result: { keys: await runGuitarIntake(source, prefix, { signal, report }) } };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  },
};

/** Download a URL's audio, separate it and transcribe every stem. */
const importMedia: JobHandler = {
  failure: 'Import failed',
  async run(context) {
    if (!urlImportEnabled()) throw new UserFacingError(URL_IMPORT_OFF);
    const { job, signal, report } = context;
    const { url, contentSourceId } = payloadOf(job, 'import');
    const prefix = `content/${contentSourceId}`;

    report('downloading', 0.05);
    const media = await extractMedia(url, signal);
    try {
      const safeTitle = media.title.replace(/[/\\:*?"<>|]/g, '_').slice(0, 200);
      const r2Key = `${prefix}/original/${safeTitle}.wav`;
      const trackId = await recordImportedTrack(context, contentSourceId, media, r2Key);

      report('uploading', 0.2);
      await uploadFile(r2Key, media.filePath, 'audio/wav', signal);

      const stems = await runDemucs(r2Key, prefix, { signal, report: band(report, 0.22, 0.85) });
      const notes = await transcribeStems(stems, context, 0.85, 0.97);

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
          await tx.update(schema.tracks).set({ status: 'ready' }).where(unplayableTracks(contentSourceId));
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

/** Tracks that play this content and are waiting for it. */
function waitingTracks(contentSourceId: string) {
  return and(
    eq(schema.tracks.contentSourceId, contentSourceId),
    inArray(schema.tracks.status, ['uploaded', 'processing']),
  );
}

/** Those, and the ones an earlier failure or the content's expiry left without it. */
function unplayableTracks(contentSourceId: string) {
  return and(
    eq(schema.tracks.contentSourceId, contentSourceId),
    inArray(schema.tracks.status, ['uploaded', 'processing', 'error', 'needs_parts']),
  );
}

/**
 * The notes of every stem, in the `from` to `to` share of the job's progress. A stem that cannot be
 * read is left without notes; an outage stops the job, so that it is tried again.
 */
async function transcribeStems(
  stems: StemResult[],
  { signal, report }: Pick<JobContext, 'signal' | 'report'>,
  from: number,
  to: number,
): Promise<Map<string, NoteEvent[]>> {
  const notes = new Map<string, NoteEvent[]>();
  const step = (to - from) / Math.max(stems.length, 1);
  for (const [index, stem] of stems.entries()) {
    const start = from + index * step;
    try {
      const hooks = { signal, report: band(report, start, start + step) };
      notes.set(stem.stemType, await runTranscription(stem.r2Key, hooks));
    } catch (err) {
      signal.throwIfAborted();
      // An outage is not the stem's fault: without this the song would be ready and have no notes.
      if (isConnectionFault(err)) throw err;
      console.warn(`Transcription failed for ${stem.stemType} stem (non-fatal):`, err);
    }
  }
  return notes;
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

/**
 * The import's track: the one an earlier attempt or an earlier import left without its content, else
 * a new one. All of it is written under the claim, or not at all.
 */
async function recordImportedTrack(
  { db, job }: JobContext,
  contentSourceId: string,
  media: MediaResult,
  r2Key: string,
): Promise<string> {
  const values = {
    title: media.title,
    status: 'processing',
    r2Key,
    originalFilename: basename(r2Key),
    fileSizeBytes: media.fileSizeBytes,
    contentType: 'audio/wav',
    contentSourceId,
  } as const;
  return db.transaction(async (tx) => {
    const trackId = job.trackId ?? (await findTrackToRevive(tx, job, contentSourceId)) ?? crypto.randomUUID();
    if (!(await setJobTrack(tx, job, trackId))) throw new Error('Another worker holds this job');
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

    const revived = await tx
      .update(schema.tracks)
      .set(values)
      .where(eq(schema.tracks.id, trackId))
      .returning({ id: schema.tracks.id });
    if (revived.length === 0) {
      if (job.trackId) throw new UserFacingError('The track was deleted');
      const project = await getOrCreateProject(tx, job.workspaceId, job.userId);
      await tx.insert(schema.tracks).values({
        ...values,
        id: trackId,
        projectId: project.id,
        userId: job.userId,
        instrument: 'full_mix',
      });
    }
    return trackId;
  });
}

async function findTrackToRevive(tx: Transaction, job: Job, contentSourceId: string): Promise<string | undefined> {
  const track = await tx.query.tracks.findFirst({
    where: and(unplayableTracks(contentSourceId), eq(schema.tracks.userId, job.userId)),
    orderBy: schema.tracks.createdAt,
  });
  return track?.id;
}

export const jobHandlers: Record<JobKind, JobHandler> = { import: importMedia, split, transcribe, analysis, guitar };
