import { twinStageEnabled } from '$lib/server/twin-stage.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ twinStage: twinStageEnabled() });
