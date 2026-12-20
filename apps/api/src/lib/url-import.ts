/** What a person reads when something would have to download from a link and may not. */
export const URL_IMPORT_OFF = 'Importing from a link is not available';

/**
 * Whether this deployment may download media from a link, for an import or for a guitar intake. Off
 * unless `URL_IMPORT_ENABLED` is exactly `true`, and read where a job is queued and where it runs.
 */
export function urlImportEnabled(): boolean {
  return process.env.URL_IMPORT_ENABLED === 'true';
}
