import { error } from '@sveltejs/kit';
import { requireWritableKey } from '$lib/server/access.js';
import { isLocalStorage, writeLocalFile } from '$lib/server/storage.js';
import type { RequestHandler } from './$types';

/** The upload target of the local storage mode. With R2, the browser uploads to a signed URL instead. */
export const PUT: RequestHandler = async ({ request, url, locals }) => {
  if (!locals.accessToken) throw error(401, 'Unauthorized');
  if (!isLocalStorage()) throw error(404, 'Not found');

  const key = url.searchParams.get('key');
  if (!key) throw error(400, 'Missing key parameter');

  // Only allow track file paths
  if (!key.startsWith('tracks/')) {
    throw error(403, 'Forbidden path');
  }
  await requireWritableKey(locals, key);

  const body = await request.arrayBuffer();
  await writeLocalFile(key, new Uint8Array(body));

  return new Response(null, { status: 200 });
};
