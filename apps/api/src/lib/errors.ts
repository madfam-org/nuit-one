/** An error whose message may be shown to the person who asked for the work. */
export class UserFacingError extends Error {
  override name = 'UserFacingError';
}

/** Postgres: the table a query names does not exist. */
const UNDEFINED_TABLE = '42P01';

const CONNECTION_CODES = new Set([
  // Node
  ...['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH'],
  // postgres-js
  ...['CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'CONNECT_TIMEOUT'],
  // Postgres: shutting down, crashed, starting up
  ...['57P01', '57P02', '57P03'],
]);

function* chain(err: unknown): Generator<Record<string, unknown>> {
  for (let depth = 0; depth < 5 && typeof err === 'object' && err !== null; depth++) {
    yield err as Record<string, unknown>;
    err = (err as { cause?: unknown }).cause;
  }
}

/** The database or the storage could not be reached, or answered that it is in trouble. */
export function isConnectionFault(err: unknown): boolean {
  for (const { code, $metadata } of chain(err)) {
    if (typeof code === 'string' && (CONNECTION_CODES.has(code) || /^08\w{3}$/.test(code))) return true;
    const status = ($metadata as { httpStatusCode?: number } | undefined)?.httpStatusCode;
    if (status !== undefined && status >= 500) return true;
  }
  return false;
}

/** The release is ahead of the database: a migration it needs has not been applied. */
export function isMigrationPending(err: unknown): boolean {
  for (const { code } of chain(err)) if (code === UNDEFINED_TABLE) return true;
  return false;
}
