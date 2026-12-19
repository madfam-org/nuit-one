import { schema } from '@nuit-one/db';
import { eq } from 'drizzle-orm';
import { requireProject } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { Actions, PageServerLoad } from './$types';

const ALLOWED_TIME_SIGNATURES = ['4/4', '3/4', '6/8', '2/4', '5/4', '7/8', '12/8'];

export const load: PageServerLoad = async ({ params, locals }) => {
  const project = await requireProject(locals, params.projectId);

  return {
    project: {
      id: project.id,
      name: project.name,
      tempoBpm: project.tempoBpm ?? 120,
      timeSignature: project.timeSignature ?? '4/4',
    },
  };
};

export const actions: Actions = {
  updateTempo: async ({ request, params, locals }) => {
    const formData = await request.formData();
    const tempoBpm = parseInt(formData.get('tempoBpm') as string, 10);

    if (Number.isNaN(tempoBpm) || tempoBpm < 20 || tempoBpm > 300) {
      return { error: 'Tempo must be between 20 and 300 BPM' };
    }

    const project = await requireProject(locals, params.projectId);
    await db.update(schema.projects).set({ tempoBpm }).where(eq(schema.projects.id, project.id));

    return { success: true };
  },

  updateTimeSignature: async ({ request, params, locals }) => {
    const formData = await request.formData();
    const timeSignature = formData.get('timeSignature') as string;

    if (!ALLOWED_TIME_SIGNATURES.includes(timeSignature)) {
      return { error: 'Invalid time signature' };
    }

    const project = await requireProject(locals, params.projectId);
    await db.update(schema.projects).set({ timeSignature }).where(eq(schema.projects.id, project.id));

    return { success: true };
  },
};
