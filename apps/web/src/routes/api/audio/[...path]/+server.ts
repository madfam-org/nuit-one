import { schema } from '@nuit-one/db';
import { error, redirect } from '@sveltejs/kit';
import { and, eq, lt } from 'drizzle-orm';
import { requireReadableKey } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import { getDownloadUrl, isLocalStorage, readLocalFile } from '$lib/server/storage.js';
import type { RequestHandler } from './$types';

/** `demo/<song>/<stem>.wav` */
const DEMO_RECORDING = /^demo\/[a-z-]+\/[a-z]+\.wav$/;

/**
 * COEP-safe audio proxy.
 * In local mode: reads file directly from filesystem.
 * In R2 mode: fetches audio using a signed URL on the server side,
 * then streams it to the client with same-origin CORP headers.
 * Demo recordings are answered with their address among the site's static files.
 * Supports tracks/, content/, and demo/ path prefixes.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
  if (!locals.accessToken) throw error(401, 'Unauthorized');

  const r2Key = params.path;
  if (!r2Key) throw error(400, 'Missing path');

  // Block path traversal and null bytes for all paths
  if (r2Key.includes('..') || r2Key.includes('\0')) {
    throw error(403, 'Invalid path');
  }

  // The demo recordings are static files of the site, which the server finds wherever it runs from.
  if (DEMO_RECORDING.test(r2Key)) throw redirect(307, `/${r2Key}`);

  // Only allow audio file paths under tracks/ or content/
  if (!r2Key.startsWith('tracks/') && !r2Key.startsWith('content/')) {
    throw error(403, 'Forbidden path');
  }
  await requireReadableKey(locals, r2Key);

  // Track access for content sources (debounced: only update if last access > 1 hour ago)
  if (r2Key.startsWith('content/')) {
    const parts = r2Key.split('/');
    const contentSourceId = parts[1];
    if (contentSourceId) {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      // Fire-and-forget: don't block the audio response for DB writes
      db.update(schema.contentSources)
        .set({ lastAccessedAt: new Date() })
        .where(and(eq(schema.contentSources.id, contentSourceId), lt(schema.contentSources.lastAccessedAt, oneHourAgo)))
        .catch(() => {});
    }
  }

  if (isLocalStorage()) {
    try {
      const data = await readLocalFile(r2Key);
      return new Response(data as Uint8Array<ArrayBuffer>, {
        headers: {
          'Content-Type': 'audio/wav',
          'Content-Length': String(data.byteLength),
          'Cross-Origin-Resource-Policy': 'same-origin',
          'Cache-Control': 'private, max-age=3600',
        },
      });
    } catch {
      throw error(404, 'Audio file not found');
    }
  }

  const signedUrl = await getDownloadUrl(r2Key);
  const upstream = await fetch(signedUrl);

  if (!upstream.ok) {
    throw error(upstream.status, 'Failed to fetch audio from storage');
  }

  return new Response(upstream.body, {
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'audio/wav',
      'Content-Length': upstream.headers.get('Content-Length') ?? '',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': 'private, max-age=3600',
    },
  });
};
