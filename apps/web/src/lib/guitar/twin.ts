/**
 * The twin pack the guitar views draw: the fretted neck of the hyperobjects commons at its classical
 * size. It is served from this origin, under `static/twins/`, where it is committed with its
 * provenance (docs/architecture/twin-packs.md).
 */

const FOLDER = '/twins/fretted-neck-assembly/classical-650';

/** The pack's data file. The model it names is beside it. */
export const FRETTED_NECK_TWIN_URL = `${FOLDER}/fretted-neck-assembly.classical-650.twin.json`;

/** What the pack was built from, with what, and under which licence. */
export const FRETTED_NECK_PROVENANCE_URL = `${FOLDER}/PROVENANCE.json`;

/** The independent sound-bank preview still binds to the earlier neck above.
 * The playable studio draws and sounds the complete, checked assembly. */
const GUITAR = '/twins/classical-guitar/classical-650';
export const CLASSICAL_GUITAR_TWIN_URL = `${GUITAR}/classical-guitar.classical-650.twin.json`;
export const CLASSICAL_GUITAR_PROVENANCE_URL = `${GUITAR}/PROVENANCE.json`;
