// SPDX-License-Identifier: MIT
import { prepare } from "../player/perform.mjs";
import { applyBalance } from "./balance.mjs";
import { profiles } from "./profiles.mjs";
import { applyStroke } from "./stroke.mjs";

// A different assembly revision, missing calibration or unsupported
// articulation must keep the original response.
export function responseProfile(voice, table = profiles) {
	const { origin, response } = voice.net;
	const row = table[origin.slug];
	if (
		!voice.fit ||
		voice.fit.tag !== voice.tag ||
		// The default stroke can infer an event (e.g. a closed hi-hat)
		// from the port. An explicit technique must also match that event.
		(voice.c.technique !== "main" && voice.c.technique !== voice.tag) ||
		!row ||
		row.twin !== origin.twin ||
		row.count !== response.ids?.length
	)
		return null;
	return Object.hasOwn(row.byTag, voice.tag) ? row.byTag[voice.tag] : null;
}

// Make one shared plan for the audio renderer and the spatial observer.
export function prepareGesture(program, index, settings = {}) {
	const voice = prepare(program, index, settings);
	if (settings.balance !== false) applyBalance(voice, responseProfile(voice));
	if (settings.stroke != null) applyStroke(voice, settings.stroke);
	return voice;
}
