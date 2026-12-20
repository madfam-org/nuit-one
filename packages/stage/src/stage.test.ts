import { readFileSync } from 'node:fs';
import { type BufferAttribute, InstancedMesh, Mesh, type MeshLambertMaterial, type Points, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { StageEvent } from './events.js';
import type { TwinPack } from './pack.js';
import { Stage } from './stage.js';
import { isTwinData } from './twin.js';

// The pack the web app serves, as it is committed: the scene is built from the real model.
const FOLDER = new URL('../../../apps/web/static/twins/fretted-neck-assembly/classical-650/', import.meta.url);
const STEM = 'fretted-neck-assembly.classical-650';

function readPack(): TwinPack {
  const twin: unknown = JSON.parse(readFileSync(new URL(`${STEM}.twin.json`, FOLDER), 'utf8'));
  if (!isTwinData(twin)) throw new Error('the committed data file is not a twin');
  const bytes = readFileSync(new URL(`${STEM}.glb`, FOLDER));
  return { twin, model: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
}

const EVENTS: StageEvent[] = [
  { id: 0, onset: 0, offset: 2, note: 45, velocity: 90, target: { playable: 'string_5' }, group: 0 },
  { id: 1, onset: 1, offset: 2, note: 57, velocity: 90, target: { playable: 'string_3', fret: 'fret_2' }, group: 1 },
  {
    id: 2,
    onset: 3,
    offset: 4,
    note: 76,
    target: { playable: 'string_1' },
    techniques: [{ kind: 'harmonic', touch: 'fret_12' }],
  },
];

const pack = readPack();
const stage = await Stage.create(pack, EVENTS);

const meshNamed = (name: string) => stage.object.getObjectByName(name);
const uniformsOf = (name: string): Record<string, { value: number }> => {
  const mesh = meshNamed(name) as Mesh;
  return (mesh.material as MeshLambertMaterial).userData.uniforms;
};
/** How many instances drawn from `name` are lit. */
const litCount = (name: string): number => {
  let lit = 0;
  stage.object.traverse((object) => {
    if (!(object instanceof InstancedMesh) || object.name !== name) return;
    for (const value of (object.geometry.getAttribute('aLit') as BufferAttribute).array) lit += value;
  });
  return lit;
};

describe('Stage, built from the committed pack', () => {
  it('draws every part of the pack and nothing else with a shape', () => {
    expect(stage.counts.nodes).toBe(pack.twin.nodes.length);
    const strings = pack.twin.playables.filter((p) => p.role === 'string').map((p) => p.node);
    const drawnStrings: string[] = [];
    let instances = 0;
    let marks = 0;
    stage.object.traverse((object) => {
      if (object instanceof InstancedMesh) {
        // Whatever is not a string is an instanced part of the pack, named after what it was drawn from.
        expect(object.name).toMatch(/^(standard|cartridge):/);
        instances += object.count;
      } else if (object instanceof Mesh) {
        drawnStrings.push(object.name);
      } else if ((object as Points).isPoints) {
        marks += 1;
      }
    });
    expect(drawnStrings.sort()).toEqual([...strings].sort());
    expect(instances + strings.length).toBe(pack.twin.nodes.length);
    expect(marks).toBe(1);
  });

  it("draws all the frets as instances of one of the pack's own frets, and the tuners of its one tuner", () => {
    const fretCount = pack.twin.playables.filter((p) => p.role === 'fret').length;
    const frets = meshNamed('standard:fret-wire') as InstancedMesh;
    expect(frets).toBeInstanceOf(InstancedMesh);
    expect(frets.count).toBe(fretCount);
    expect((meshNamed('standard:tuning-machine') as InstancedMesh).count).toBe(6);
    // Neck, fingerboard, nut, frets, tuners, six strings and the marks.
    expect(stage.counts.drawn).toBe(12);
    expect(stage.counts.instanced).toBe(fretCount - 1 + 5);
  });

  it('stays inside its budget of triangles', () => {
    // The pack itself is 4,306 triangles. Each string is cut into 48 slices so that it can bend.
    expect(stage.counts.triangles).toBeGreaterThan(4_306);
    expect(stage.counts.triangles).toBeLessThan(40_000);
    for (const string of stage.model.twin.strings) {
      const mesh = meshNamed(string.playable.node) as Mesh;
      expect((mesh.geometry.getIndex()?.count ?? 0) / 3).toBeLessThan(6_000);
    }
  });

  it('cuts each string along its length, from its nut end to its saddle', () => {
    for (const string of stage.model.twin.strings) {
      const mesh = meshNamed(string.playable.node) as Mesh;
      const along = Array.from((mesh.geometry.getAttribute('aAlong') as BufferAttribute).array);
      expect(Math.min(...along)).toBeCloseTo(0, 0);
      expect(Math.max(...along)).toBeCloseTo(string.length, 0);
      expect(new Set(along.map((value) => Math.round(value))).size).toBeGreaterThan(32);
    }
  });

  it('is still until its time changes, and again after it is given a new shape', () => {
    expect(stage.update(0.5)).toBe(true);
    expect(stage.update(0.5)).toBe(false);
    stage.setAspect(2);
    expect(stage.update(0.5)).toBe(true);
    expect(stage.update(0.5)).toBe(false);
    expect(stage.update(0.6)).toBe(true);
  });

  it('bends a stopped string from its stop to its saddle and lights the fret', () => {
    stage.update(1.3);
    const stop = pack.twin.playables.find((p) => p.id === 'string_3')?.frets?.find((f) => f.fret === 'fret_2');
    expect(uniformsOf('string_3').uStop?.value).toBeCloseTo(stop?.distance ?? -1, 6);
    expect(uniformsOf('string_5').uStop?.value).toBe(0);
    expect(litCount('standard:fret-wire')).toBe(1);
    expect(stage.shown.litFretNodes).toEqual(['fret_2']);
  });

  it('puts the lights out when the note ends', () => {
    stage.update(2.5);
    expect(litCount('standard:fret-wire')).toBe(0);
    expect(uniformsOf('string_3').uDeflection?.value).toBe(0);
  });

  it('moves a harmonic in two halves, with no fret lit', () => {
    stage.update(3.2);
    expect(uniformsOf('string_1').uMode?.value).toBe(2);
    expect(uniformsOf('string_1').uStop?.value).toBe(0);
    expect(litCount('standard:fret-wire')).toBe(0);
  });

  it('draws one mark for each target that sounds, is next or is coming', () => {
    stage.update(0.5);
    const marks = meshNamed('marks') as Points;
    expect(marks.geometry.drawRange.count).toBe(stage.shown.marks.length);
    expect(stage.shown.marks.map((m) => m.state).sort()).toEqual(['next', 'sounding']);
    // The mark of the stop that is next sits where string 3 crosses fret 2, in the pack's own numbers.
    const position = marks.geometry.getAttribute('position') as BufferAttribute;
    const stop = pack.twin.playables.find((p) => p.id === 'string_3')?.frets?.find((f) => f.fret === 'fret_2');
    const points = [0, 1].map((i) => [position.getX(i), position.getY(i), position.getZ(i)]);
    expect(points).toContainEqual(stop?.point.map((v) => Math.fround(v)));
  });

  it('looks at the neck from the bass side, with the nut to the left', () => {
    stage.setAspect(3);
    const nut = stage.model.twin.strings[5]?.nut ?? [0, 0, 0];
    const far = stage.model.twin.strings[0]?.playable.frets?.[6]?.point ?? [0, 0, 0];
    const frame = stage.object.children[0];
    if (!frame) throw new Error('the stage has no frame');
    const project = (point: readonly number[]): Vector3 =>
      frame.localToWorld(new Vector3(point[0], point[1], point[2])).project(stage.camera);
    const lowAtNut = project(nut);
    const highAtFret7 = project(far);
    // String 6 at the nut is left of and below string 1 at the seventh fret, and both are in the picture.
    expect(lowAtNut.x).toBeLessThan(highAtFret7.x);
    expect(lowAtNut.y).toBeLessThan(highAtFret7.y);
    for (const point of [lowAtNut, highAtFret7]) {
      expect(Math.abs(point.x)).toBeLessThan(1);
      expect(Math.abs(point.y)).toBeLessThan(1);
    }
  });
});
