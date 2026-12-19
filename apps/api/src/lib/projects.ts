import { type Queryable, schema } from '@nuit-one/db';
import { eq } from 'drizzle-orm';

/** Find the workspace's project or create the "Imported Songs" default. */
export async function getOrCreateProject(db: Queryable, workspaceId: string, userId: string) {
  const project = await db.query.projects.findFirst({ where: eq(schema.projects.workspaceId, workspaceId) });
  if (project) return project;
  const [created] = await db
    .insert(schema.projects)
    .values({ workspaceId, name: 'Imported Songs', createdBy: userId })
    .returning();
  if (!created) throw new Error('The project was not created');
  return created;
}
