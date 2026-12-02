/*
===========================================================================

presentation-due.test.mjs - a settled entity's skipped work changes nothing

The presentation skips resolve (actor-appearance.ts) and decide
(actor-motion.ts) for an entity whose last steady result still holds, and
publishes its kept actor again with only its clocks advanced
(actor-advance.ts; the rules in presentation-due.ts). The settle scenario
(tools/perf/presentation/scenarios.mjs) stands a crowd still, then hands
each entity one kind of input. It runs through the presentation twice in
one process, with the production rules and with always-due rules that
resolve, decide and build the actor for every entity every frame: every
frame's outputs must be the same, and the production run must have
skipped all three.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../../.." );
const { SCENARIOS } = await import( "../../tools/perf/presentation/scenarios.mjs" );
const { createPresentationHarness } = await import( "../../tools/perf/presentation/harness.mjs" );
const { PRESENTATION_DUE } = await import( "../../src/engine/runtime/characters/presentation-due.ts" );
const { createActorSnapshots } = await import( "../../src/engine/runtime/renderer/characters/actor-snapshots.ts" );
const { sameRow, clockShaped } = await import( "../helpers/renderer-row.mjs" );
const { clocked } = await import( "../../src/engine/foundation/animation/actor-clock.ts" );
// The settle scenario's seed, and the share of presented entities the
// production rule must skip: its crowd stands still most of the run.
const SEED = 1;
const SKIPPED_SHARE = .5;
// The share of renderer copies that must copy only clocks (#4751): a
// producer whose fields hold republishes its actor with a clock entry,
// and the renderer copies its clocks alone; a producer that instead
// publishes its stored actor without an entry copies in full here, so
// this share falls. The rest are honest copies: the local player and
// the moving peers are rebuilt as their poses change. 79% here.
const CLOCK_COPY_SHARE = .75;
/*
================
freezeDeep

The publication contract a frozen actor makes (actor-advance.ts): nothing
it references changes after it is published but its clocks (layers and
the model animation frame, which the renderer copies every frame). Every
object a frozen published actor reaches is frozen here, so a producer that
changes one later throws, and the presentation reports the frame's error.
================
*/
function freezeDeep( actor ) {
	if ( !Object.isFrozen( actor ) ) return;
	const walk = value => {
		if ( value === null || typeof value !== "object" || ArrayBuffer.isView( value ) || Object.isFrozen( value ) ) {
			return;
		}
		Object.freeze( value );
		for ( const nested of Object.values( value ) ) walk( nested );
	};
	for ( const [key, value] of Object.entries( actor ) ) {
		if ( key !== "layers" && key !== "modelAnimation" ) walk( value );
	}
}

/*
================
replay

Every frame's outputs of one run of the session, encoded, and how often
each rule was asked and answered not due. The published actors also enter
the renderer's snapshot owner and, each frame, a fresh owner that has
seen nothing and so copies every actor in full: every frame's rows must
be the same (sameRow). The republication is audited as it passes (#4751):
no effect actor may differ from its row's last source only in its clocks
on consecutive frames (it should have been that source, republished
with an entry), and no actor may be its row's last source without an
entry while its clocks move (a body held while its model loads is
republished clock-frozen, and may). Bodies are outside the first half:
the local player and riders are decided fresh every frame by design.
================
*/
async function replay( session, rules ) {
	const reused = createActorSnapshots();
	let rowsDiffer = -1, frame = 0;
	// Each frame's last source per gid and its resolved clocks, for the
	// republication audit above: clock-shaped copies (clockShaped) count
	// only on consecutive frames, since one rebuild on a changed input
	// (a new appearance, a turned aim) is a copy by design and the churn
	// is the violation.
	let lastSource = new Map(),
		lastResolved = new Map(),
		clockShapedCount = 0,
		entrylessMoved = 0,
		clockShapedGids = new Set(),
		frameClockShaped = new Set();
	const asked = { appearance: 0, motion: 0, record: 0 }, skipped = { appearance: 0, motion: 0, record: 0 };
	const counted = kind => ( retained, stamp ) => {
		asked[kind]++;
		const due = rules[kind]( retained, stamp );
		if ( !due ) skipped[kind]++;
		return due;
	};
	const harness = await createPresentationHarness( ROOT, session, {
		due: { appearance: counted( "appearance" ), motion: counted( "motion" ), record: counted( "record" ) },
		actors: ( actors, portraits, clocks = new Map() ) => {
			for ( const actor of actors ) freezeDeep( actor );
			for ( const clock of clocks.values() ) freezeDeep( clock );
			for ( const actor of actors ) {
				const previous = lastSource.get( actor.gid );
				if ( previous === actor ) {
					if ( !clocks.has( actor ) ) {
						const resolved = clocked( actor, clocks ), before = lastResolved.get( actor.gid );
						if (
							!before || resolved.time !== before.time || resolved.layers !== before.layers ||
							resolved.modelAnimation !== before.modelAnimation
						) entrylessMoved++;
					}
				} else if (
					previous && (actor.effectEntity || actor.deferredParticle || actor.attachment) &&
					clockShaped( actor, previous )
				) {
					frameClockShaped.add( actor.gid );
					if ( clockShapedGids.has( actor.gid ) ) clockShapedCount++;
				}
			}
			clockShapedGids = frameClockShaped;
			frameClockShaped = new Set();
			lastSource = new Map( actors.map( actor => [ actor.gid, actor ] ) );
			lastResolved = new Map( actors.map( actor => [ actor.gid, clocked( actor, clocks ) ] ) );
			if (
				!sameRow( reused.update( actors, clocks ), createActorSnapshots().update( actors, clocks ) ) &&
				rowsDiffer < 0
			) {
				rowsDiffer = frame;
			}
		}
	} );
	const frames = [];
	try {
		for ( ; frame < harness.frames; frame++ ) frames.push( JSON.stringify( harness.step( frame ) ) );
	} finally {
		harness.dispose();
	}
	return { frames, asked, skipped, rowsDiffer, copies: reused.stats(), clockShapedCount, entrylessMoved };
}

/*
================
TestSkippedWorkMatchesForced
================
*/
test("skipped resolves, decides and actor builds present every frame as doing them all does", async () => {
	const session = SCENARIOS.settle( SEED );
	const always = () => true;
	const forced = await replay( session, { appearance: always, motion: always, record: always } ),
		production = await replay( session, PRESENTATION_DUE );
	assert.deepEqual( forced.skipped, { appearance: 0, motion: 0, record: 0 } );
	assert.equal( production.frames.length, forced.frames.length );
	for ( let i = 0; i < forced.frames.length; i++ ) {
		assert.equal( production.frames[i], forced.frames[i], `frame ${i}` );
		assert.equal( JSON.parse( production.frames[i] ).reads.error, null, `frame ${i} error` );
	}
	assert.equal( production.rowsDiffer, -1, `renderer rows differ from frame ${production.rowsDiffer}` );
	assert.equal( forced.rowsDiffer, -1, `renderer rows differ from frame ${forced.rowsDiffer}` );
	// Producers publish clocks through the table (#4751): they republish
	// their last actor with an entry rather than build a copy that
	// differs only in clocks, and never republish it entry-less while
	// its clocks move.
	assert.equal( production.clockShapedCount, 0, "a producer built a copy that differs only in clocks" );
	assert.equal( production.entrylessMoved, 0, "a producer republished without an entry while its clocks moved" );
	const { copies, clockCopies } = production.copies;
	assert.ok(
		clockCopies > (copies + clockCopies) * CLOCK_COPY_SHARE,
		`${clockCopies} of ${copies + clockCopies} copied clocks only`
	);
	for ( const kind of [ "appearance", "motion", "record" ] ) {
		assert.ok(
			production.skipped[kind] > production.asked[kind] * SKIPPED_SHARE,
			`${production.skipped[kind]} of ${production.asked[kind]} ${kind} rule answers skipped`
		);
	}
});
