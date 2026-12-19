import { describe, expect, it } from 'vitest';
import { isConnectionFault, isMigrationPending } from './errors.js';

describe('error kinds', () => {
  it.each([
    { code: 'ECONNRESET' },
    { code: 'CONNECTION_CLOSED' },
    { code: '57P01' },
    { code: '08006' },
    { $metadata: { httpStatusCode: 503 } },
    { cause: { code: 'ECONNREFUSED' } },
  ])('%j is a connection fault', (err) => {
    expect(isConnectionFault(err)).toBe(true);
  });

  it.each([
    new Error('demucs exited with code 1'),
    { code: '23505' },
    { $metadata: { httpStatusCode: 404 } },
    null,
    'x',
  ])('%j is not', (err) => {
    expect(isConnectionFault(err)).toBe(false);
  });

  it('tells a missing table from other database errors', () => {
    expect(isMigrationPending({ code: '42P01' })).toBe(true);
    expect(isMigrationPending({ code: '42703' })).toBe(false);
  });
});
