/*
===========================================================================

fps-verify.mjs - what a window claims, checked against what the client held

--frames runs the scenario again under frame capture after its timed
window and judges the frames against what the run promises
(core/scene-evidence.mjs): the camera turned in a drag, a living crowd
moved, dressed and imbued, it snowed. After every window the world's
resident and visible counts and the held weather are printed too, so an
A/B's two sides can be seen to measure the same scene.

===========================================================================
*/
import { BUSY_IMBUE_SKILL, parseActivity } from "../core/crowd-activity.mjs";
import { captureFrames, judgeFrames } from "../core/scene-evidence.mjs";
import { drive } from "./fps-drive.mjs";

const MS_PER_SECOND = 1000;

/*
================
promises

What the run promises the frames show for scenario name.
================
*/
function promises( bench, name ) {
	const activity = parseActivity( bench.options.act ), crowd = !!bench.crowd;
	return {
		camera: name === "drag" || name === "combat" && bench.options.combatCamera,
		actors: crowd && activity.walk + activity.roam + activity.busy > 0,
		dress: crowd && activity.busy > 0,
		imbue: crowd && activity.busy > 0,
		snow: bench.options.snow
	};
}

/*
================
verifyWindow

After the timed window, the scenario again under frame capture, judged
against what this run promises.
================
*/
export async function verifyWindow( bench, name ) {
	const { page, options, location } = bench;
	const [, input] = await drive( bench, name, options.seconds * MS_PER_SECOND );
	const frames = await captureFrames( {
		page,
		input,
		count: options.frames,
		intervalMs: options.frameMs,
		dir: options.out,
		prefix: `${location.name}-${name}`,
		imbue: BUSY_IMBUE_SKILL
	} );
	const verdict = judgeFrames( frames, promises( bench, name ) );
	console.log( `  verify ${location.name}/${name}: ${JSON.stringify( verdict )}` );
	return verdict;
}

/*
================
worldCounts

The world's resident and visible counts after the window (#4692): static
groups (GPU-culled, never walked), walked and walk-visible groups, and the
frame's bundle recordings so far; null from a bundle without the stats.
================
*/
function worldCounts( page ) {
	return page.evaluate( () => {
		const stats = globalThis.__benchRuntime.worldStats?.();
		if ( !stats ) return null;
		return {
			residentGroups: stats.residentGroups,
			staticGroups: stats.staticGroups,
			walkedGroups: stats.walkedGroups,
			visibleGroups: stats.visibleGroups,
			bundleRecords: stats.bundleRecords
		};
	} );
}

/*
================
heldWeather

The held weather mode and the weather owner's drop counters.
================
*/
function heldWeather( page ) {
	return page.evaluate( () => ({
		mode: globalThis.__benchRuntime.gameplay()?.weather?.mode ?? null,
		drops: globalThis.__benchRuntime.worldStats?.()?.weather ?? null
	}) );
}

/*
================
reportScene

The world counts after scenario name's window, and with held weather its
mode and drops: an A/B's two sides must hold the same weather.
================
*/
export async function reportScene( bench, name ) {
	console.log( `  verify world ${name}: ${JSON.stringify( await worldCounts( bench.page ) )}` );
	if ( !bench.options.snow && !bench.options.rain ) return;
	console.log( `  verify weather ${name}: ${JSON.stringify( await heldWeather( bench.page ) )}` );
}
