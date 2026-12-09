/*
===========================================================================

fps-drive.mjs - each fps-bench scenario's input and its window length

A scenario's input is a function of more() (whether the window still
runs) that drives the page until more() says stop (scenarios.mjs). drive
picks it, does what the scenario needs before its window (approaching a
monster), and names how long the measured span may last.

===========================================================================
*/
import { keepGoing, drag, walk, approach, fight, cross, combat } from "./scenarios.mjs";

// A region crossing runs until arrival, at most this long.
const CROSS_LIMIT_MS = 30000;

/*
================
combatInput

The combat scenario's input. measure() keeps no return value, so the
window's evidence rides the scene. With --combat-camera the drag scenario's
right-button turn runs through the fight (the casts are session commands,
never the mouse), so a fight is measured as a player sees one: the camera
moving while every skill lands. The turn stops with the fight, even when
the fight's evidence throws.
================
*/
function combatInput( bench ) {
	return async more => {
		if ( !bench.options.combatCamera ) {
			bench.scene.evidence = await combat( bench.page, more, bench.scene );
			return;
		}
		let fighting = true;
		const turning = drag( bench.page, () => fighting && more() );
		try {
			bench.scene.evidence = await combat( bench.page, more, bench.scene );
		} finally {
			fighting = false;
			await turning;
		}
	};
}

/*
================
drive

The input of scenario name for a window of ms (a cross runs to arrival,
at most CROSS_LIMIT_MS), as [ ms, input ].
================
*/
export async function drive( bench, name, ms ) {
	const page = bench.page;
	if ( name === "combat" ) return [ ms, combatInput( bench ) ];
	if ( name === "still" ) return [ ms, more => keepGoing( page, more ) ];
	if ( name === "drag" ) return [ ms, more => drag( page, more ) ];
	if ( name === "move" ) return [ ms, more => walk( page, more ) ];
	if ( name !== "skill" ) return [ CROSS_LIMIT_MS, await cross( page, bench.location.fixture ) ];
	await approach( page );
	return [ ms, more => fight( page, more ) ];
}
