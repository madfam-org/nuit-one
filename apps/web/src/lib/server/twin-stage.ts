import { env } from '$env/dynamic/private';

/**
 * Whether the 3D stage is shown. One switch for the pages that can show it: off unless
 * `TWIN_STAGE_ENABLED` is exactly `true`. Production does not set it.
 */
export function twinStageEnabled(): boolean {
  return env.TWIN_STAGE_ENABLED === 'true';
}
