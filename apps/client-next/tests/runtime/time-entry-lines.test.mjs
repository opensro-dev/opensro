/*
===========================================================================

time-entry-lines.test.mjs - a republished effect's clock is a held line

createTimeEntries (actor-clock.ts) publishes each frame's time with the
line that reproduces it. The line must hold while the time follows it, so
the GPU skeleton pass keeps the pose's revision instead of resampling the
effect every frame (#6049), and must be remade at a jump.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

const { createTimeEntries, lineTime } = await import(
	sourceFileUrl( "src/engine/foundation/animation/actor-clock.ts" ).href
);
const FRAME = 1 / 240;

test("a time that runs with the clock keeps one line; a jump makes a new one", () => {
	const entry = createTimeEntries(), actor = Object.freeze( { gid: 1 } ), start = 10;
	const first = entry( actor, 0, start ).clock;
	for ( let i = 1; i < 240; i++ ) {
		const published = entry( actor, i * FRAME, start + i * FRAME );
		assert.equal( published.clock, first, `frame ${i} keeps the line` );
		assert.equal( published.time, lineTime( first, start + i * FRAME ), "a kept line's own time, bit for bit" );
		assert.ok( Math.abs( published.time - i * FRAME ) < 1e-9 );
	}
	// A loop wrap: the time jumps back while the clock runs on.
	const wrapped = entry( actor, 0, start + 240 * FRAME );
	assert.notEqual( wrapped.clock, first );
	assert.equal( wrapped.clock.rate, 1 );
	assert.equal( wrapped.clock.time, 0 );
});

test("a held time gets a held line, and running again a running one", () => {
	const entry = createTimeEntries(), actor = Object.freeze( { gid: 2 } );
	entry( actor, 0.5, 1 );
	entry( actor, 0.5 + FRAME, 1 + FRAME );
	const held = entry( actor, 0.5 + FRAME, 1 + 2 * FRAME ).clock;
	assert.equal( held.rate, 0, "a released effect's frozen time holds" );
	assert.equal( entry( actor, 0.5 + FRAME, 1 + 3 * FRAME ).clock, held );
	const running = entry( actor, 0.5 + 2 * FRAME, 1 + 4 * FRAME ).clock;
	assert.equal( running.rate, 1 );
});

test("the entry last published stands while the next is written", () => {
	const entry = createTimeEntries(), actor = Object.freeze( { gid: 3 } );
	entry( actor, 0, 0 );
	const shown = entry( actor, FRAME, FRAME );
	entry( actor, 2 * FRAME, 2 * FRAME );
	assert.equal( shown.time, FRAME, "last frame's table is read during the next step" );
});
