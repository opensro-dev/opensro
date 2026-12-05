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
window's evidence rides the scene.
================
*/
function combatInput( bench ) {
	return async more => {
		bench.scene.evidence = await combat( bench.page, more, bench.scene );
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
