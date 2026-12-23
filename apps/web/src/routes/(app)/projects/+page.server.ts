import { schema } from '@nuit-one/db';
import { error, redirect } from '@sveltejs/kit';
import { desc, eq, sql } from 'drizzle-orm';
import { requireProject } from '$lib/server/access.js';
import { db } from '$lib/server/db.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.userId) throw error(401, 'Unauthorized');
  const _userId = locals.userId;
  const workspaceId = locals.workspaceId ?? '';

  const projects = await db
    .select({
      id: schema.projects.id,
      name: schema.projects.name,
      tempoBpm: schema.projects.tempoBpm,
      timeSignature: schema.projects.timeSignature,
      createdAt: schema.projects.createdAt,
      trackCount: sql<number>`(select count(*) from tracks where tracks.project_id = ${schema.projects}.id)`.as(
        'track_count',
      ),
    })
    .from(schema.projects)
    .where(eq(schema.projects.workspaceId, workspaceId))
    .orderBy(desc(schema.projects.createdAt));

  return {
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      tempoBpm: p.tempoBpm ?? 120,
      timeSignature: p.timeSignature ?? '4/4',
      trackCount: Number(p.trackCount),
      createdAt: p.createdAt?.toISOString() ?? '',
    })),
  };
};

export const actions: Actions = {
  create: async ({ request, locals }) => {
    if (!locals.userId) return { error: 'Unauthorized' };
    const userId = locals.userId;
    const workspaceId = locals.workspaceId ?? '';
    const formData = await request.formData();
    const name = (formData.get('name') as string)?.trim();
    const tempoBpm = parseInt(formData.get('tempoBpm') as string, 10) || 120;
    const timeSignature = (formData.get('timeSignature') as string) || '4/4';

    if (!name) return { error: 'Name is required' };
    if (tempoBpm < 20 || tempoBpm > 300) return { error: 'Tempo must be between 20 and 300 BPM' };

    const [project] = await db
      .insert(schema.projects)
      .values({
        workspaceId,
        name,
        tempoBpm,
        timeSignature,
        createdBy: userId,
      })
      .returning();

    throw redirect(303, `/studio/${project?.id}`);
  },

  rename: async ({ request, locals }) => {
    const formData = await request.formData();
    const id = formData.get('id') as string;
    const name = (formData.get('name') as string)?.trim();

    if (!id || !name) return { error: 'ID and name are required' };

    const project = await requireProject(locals, id);
    await db.update(schema.projects).set({ name }).where(eq(schema.projects.id, project.id));

    return { success: true };
  },

  delete: async ({ request, locals }) => {
    const formData = await request.formData();
    const id = formData.get('id') as string;

    if (!id) return { error: 'ID is required' };

    const project = await requireProject(locals, id);
    await db.delete(schema.projects).where(eq(schema.projects.id, project.id));

    return { success: true };
  },
};
