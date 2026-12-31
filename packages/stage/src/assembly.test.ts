import { readFileSync } from 'node:fs';
import { InstancedMesh, Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Stage } from './stage.js';
import { isTwinData } from './twin.js';

const folder = new URL('../../../apps/web/static/twins/classical-guitar/classical-650/', import.meta.url);
const data: unknown = JSON.parse(readFileSync(new URL('classical-guitar.classical-650.twin.json', folder), 'utf8'));
if (!isTwinData(data)) throw new Error('Expected the classical guitar');
const pack = { twin: data, model: new Uint8Array(readFileSync(new URL(data.model.file, folder))).buffer };

function visible(stage: Stage) {
  const members: string[] = [];
  stage.object.traverseVisible((o) => {
    if (o instanceof InstancedMesh) members.push(...Array<string>(o.count).fill(o.name));
    else if (o instanceof Mesh) members.push(o.name);
  });
  return members;
}

describe('the assembled guitar', () => {
  it('reveals each set of bars without moving or duplicating its members', async () => {
    const stage = await Stage.create(pack, []);
    try {
      expect(stage.counts.nodes).toBe(54);
      expect(visible(stage)).toHaveLength(54);
      const bar = 'cartridge:guitar-brace/brace';
      stage.setView('braces');
      const under = visible(stage);
      expect(under.filter((s) => s === bar)).toHaveLength(11);
      expect(under).toContain('cartridge:guitar-plate/soundboard');
      expect(under).not.toContain('cartridge:guitar-plate/back');
      expect(under).toHaveLength(14);
      stage.setView('back');
      expect(visible(stage).sort()).toEqual(
        [bar, bar, bar, 'cartridge:guitar-plate/back', 'cartridge:guitar-rim/rim'].sort(),
      );
      stage.setView('guitar');
      expect(visible(stage)).toHaveLength(54);
      stage.setView('neck');
      expect(visible(stage)).toHaveLength(54);
    } finally {
      stage.dispose();
    }
  });
  it('fits each visible mesh from either side on narrow and wide screens', async () => {
    const stage = await Stage.create(pack, []);
    try {
      for (const view of ['guitar', 'braces', 'back'] as const)
        for (const aspect of [0.8, 1.5, 2.7, 4])
          for (const tilt of [2, 24, 72]) {
            stage.setAspect(aspect);
            stage.setView(view, tilt);
            stage.update(0.2);
            let edge = 0,
              depth = 0;
            const p = new Vector3();
            stage.object.traverseVisible((o) => {
              if (!(o instanceof Mesh)) return;
              const pos = o.geometry.getAttribute('position');
              const instances = o instanceof InstancedMesh ? o.count : 1;
              for (let j = 0; j < instances; j++)
                for (let i = 0; i < pos.count; i++) {
                  p.fromBufferAttribute(pos, i);
                  if (o instanceof InstancedMesh) {
                    const matrix = o.matrix.clone();
                    o.getMatrixAt(j, matrix);
                    p.applyMatrix4(matrix);
                  }
                  p.applyMatrix4(o.matrixWorld).project(stage.camera);
                  edge = Math.max(edge, Math.abs(p.x), Math.abs(p.y));
                  depth = Math.max(depth, Math.abs(p.z));
                }
            });
            expect(edge).toBeLessThan(0.946);
            expect(depth).toBeLessThan(1);
          }
    } finally {
      stage.dispose();
    }
  });
});
