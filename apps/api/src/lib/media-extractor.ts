import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from './run-process.js';

export interface MediaMetadata {
  title: string;
  artist: string | null;
  sourceType: string;
  sourceId: string;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
}

export interface MediaResult extends MediaMetadata {
  sourceUrl: string;
  filePath: string;
  fileSizeBytes: number;
}

/**
 * Parse the JSON output from `yt-dlp --dump-json` into MediaMetadata.
 * Exported for unit testing without needing to spawn a real process.
 */
export function parseYtDlpJson(json: Record<string, unknown>): MediaMetadata {
  return {
    title: (json.title as string) ?? (json.fulltitle as string) ?? 'Untitled',
    artist: (json.uploader as string) ?? (json.artist as string) ?? (json.channel as string) ?? null,
    sourceType: ((json.extractor_key as string) ?? (json.extractor as string) ?? 'unknown').toLowerCase(),
    sourceId: (json.id as string) ?? '',
    thumbnailUrl: (json.thumbnail as string) ?? null,
    durationSeconds: (json.duration as number) ?? null,
  };
}

/** Extract metadata from a URL without downloading */
export async function extractMetadata(url: string, signal?: AbortSignal): Promise<MediaMetadata> {
  let stdout = '';
  await runProcess('yt-dlp', ['--dump-json', '--no-warnings', '--no-download', '--', url], {
    signal,
    onStdout: (text) => {
      stdout += text;
    },
  });
  try {
    return parseYtDlpJson(JSON.parse(stdout) as Record<string, unknown>);
  } catch (err) {
    throw new Error(`Failed to parse yt-dlp JSON: ${err}`);
  }
}

/** Download audio as WAV and return metadata + file info. The caller removes the file's directory. */
export async function extractMedia(url: string, signal?: AbortSignal): Promise<MediaResult> {
  const metadata = await extractMetadata(url, signal);
  const workDir = await mkdtemp(join(tmpdir(), 'nuit-media-'));

  try {
    const args = [
      // A session that only gets the muxed stream (no separate audio formats) must still succeed.
      ...['-f', 'bestaudio/best', '-x', '--audio-format', 'wav', '--audio-quality', '0'],
      ...['-o', join(workDir, 'audio.%(ext)s'), '--no-warnings', '--', url],
    ];
    await runProcess('yt-dlp', args, { signal });

    const files = await readdir(workDir);
    const wavFile = files.find((f) => f.endsWith('.wav'));
    if (!wavFile) throw new Error('yt-dlp did not produce a WAV file');

    const filePath = join(workDir, wavFile);
    const fileInfo = await stat(filePath);
    return { ...metadata, sourceUrl: url, filePath, fileSizeBytes: fileInfo.size };
  } catch (err) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}
