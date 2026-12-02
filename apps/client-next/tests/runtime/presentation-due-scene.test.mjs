/*
===========================================================================

presentation-due-scene.test.mjs - skipped work changes nothing, on an invented scene

presentation-due.test.mjs proves this on the replay tool's settle scenario,
which reads the built game assets. This file proves it with none: the
scene of tests/helpers/presentation-scene.mjs (invented bodies, items, an
effect program and the smallest GLBs the decoder admits) is served to the
replay harness through its source hook. A standing crowd stays settled to
the end; one peer each walks, changes its equipment, sits and stands,
dies, rides a horse, takes a freeze and a slow, leaves view for one frame,
attacks a monster, emotes, picks up, hosts attached motions, goes berserk,
or wears what an arena team or a job-suit rule changes; two monsters
carry a glow particle, one leaves, and the camera pulls back past the
distance that hides the other's (sceneSession lists them).

The scene runs with the production rules (presentation-due.ts) and with
always-due rules that resolve, decide and build the actor of every entity
every frame: every frame's outputs must be the same, the forced run must
skip nothing and the production run must skip most of each rule's answers.
Each run's published actors also enter the renderer's snapshot owner
and, each frame, a fresh owner that has seen nothing and so copies every
actor in full: every frame's rows must be the same. Three contracts are checked every frame:
an attached actor's holder is published with it, a model particle hides
exactly when its holder is past nine tenths of the detail distance
(model-emission.ts; the scene's holders select no override), and every
published model is in the set the renderer was last handed to retain.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../../.." );
const { sceneSession, sceneSources } = await import( "../helpers/presentation-scene.mjs" );
const { createPresentationHarness } = await import( "../../tools/perf/presentation/harness.mjs" );
const { PRESENTATION_DUE } = await import( "../../src/engine/runtime/characters/presentation-due.ts" );
const { createActorSnapshots } = await import( "../../src/engine/runtime/renderer/characters/actor-snapshots.ts" );
const { sameRow, clockShaped } = await import( "../helpers/renderer-row.mjs" );
const { clocked } = await import( "../../src/engine/foundation/animation/actor-clock.ts" );
const SEED = 1;
const RULES = [ "appearance", "motion", "record" ];
// The share of rule answers the production run must skip: the crowd
// stands still for most of the scene.
const SKIPPED_SHARE = .5;
// The detail fraction past which a model particle hides (model-emission.ts).
const PARTICLE_HIDDEN_FRACTION = Math.fround( .9 );
// The share of renderer copies that must copy only clocks (#4751): a
// producer whose fields hold republishes its actor with a clock entry,
// and the renderer copies its clocks alone; a producer that instead
// publishes its stored actor without an entry copies in full here, so
// this share falls. The rest are honest copies: the local player and
// the moving peers are rebuilt as their poses change. 74% on the scene.
const CLOCK_COPY_SHARE = .7;
// The share of a body's publications that are its last actor object again:
// 75% on the scene, whose walkers and record refreshes rebuild the rest.
const STEADY_REPUBLISHED_SHARE = .72;

/*
================
freezeDeep

The publication contract a frozen actor makes (actor-advance.ts): nothing
it references changes after it is published but its clocks. Every object
a frozen published actor reaches is frozen here, so a producer that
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

Every frame's outputs of one run of the scene, encoded; how often each
rule was asked and answered not due; the presentation errors seen; the
first frame whose two snapshot owners' rows differ, and the first frame
that breaks either contract.
================
*/
async function replay( rules ) {
	const asked = { appearance: 0, motion: 0, record: 0 }, skipped = { appearance: 0, motion: 0, record: 0 };
	const counted = kind => ( retained, stamp ) => {
		asked[kind]++;
		const due = rules[kind]( retained, stamp );
		if ( !due ) skipped[kind]++;
		return due;
	};
	const reused = createActorSnapshots();
	let frame = 0, rowsDiffer = -1, published = [];
	// Each frame's actors by gid, and how often a body's actor was the same
	// object as on the frame before (republished) or a new one (rebuilt).
	let lastByGid = new Map(), republishedCount = 0, rebuiltCount = 0;
	// Each frame's last source per gid and its resolved clocks, for the
	// republication audit in the actors callback (#4751): clock-shaped
	// copies (clockShaped) count only on consecutive frames, since one
	// rebuild on a changed input (a new appearance, a turned aim) is a
	// copy by design and the churn is the violation.
	let lastSource = new Map(),
		lastResolved = new Map(),
		clockShapedCount = 0,
		entrylessMoved = 0,
		firstClockShaped = "",
		firstEntryless = "",
		clockShapedGids = new Set(),
		frameClockShaped = new Set();
	const sources = sceneSources();
	const harness = await createPresentationHarness( ROOT, sceneSession( SEED ), {
		due: { appearance: counted( "appearance" ), motion: counted( "motion" ), record: counted( "record" ) },
		source: pathname => sources.get( pathname ) ?? null,
		actors: ( actors, portraits = [], clocks = new Map() ) => {
			for ( const actor of actors ) freezeDeep( actor );
			for ( const clock of clocks.values() ) freezeDeep( clock );
			for ( const actor of actors ) {
				// The republication audit (#4751): no effect actor may
				// differ from its row's last source only in its clocks on
				// consecutive frames (it should have been that source,
				// republished with an entry), and no actor may be that
				// source without an entry while its clocks move (a body
				// held while its model loads is republished clock-frozen,
				// and may). Bodies are outside the first half: the local
				// player and riders are decided fresh every frame by
				// design, and a body's measure is the republished share
				// below.
				const previous = lastSource.get( actor.gid );
				if ( previous === actor ) {
					if ( !clocks.has( actor ) ) {
						const resolved = clocked( actor, clocks ), before = lastResolved.get( actor.gid );
						if (
							!before || resolved.time !== before.time || resolved.layers !== before.layers ||
							resolved.modelAnimation !== before.modelAnimation
						) {
							entrylessMoved++;
							if ( !firstEntryless ) firstEntryless = `frame ${frame} gid ${actor.gid} ${actor.model}`;
						}
					}
				} else if (
					previous && (actor.effectEntity || actor.deferredParticle || actor.attachment) &&
					clockShaped( actor, previous )
				) {
					frameClockShaped.add( actor.gid );
					if ( clockShapedGids.has( actor.gid ) ) {
						clockShapedCount++;
						if ( !firstClockShaped ) firstClockShaped = `frame ${frame} gid ${actor.gid} ${actor.model}`;
					}
				}
				// Bodies only, for the republished share below: a fade is
				// a copy by design.
				if ( actor.effectEntity || actor.deferredParticle || actor.attachment || actor.opacity !== undefined ) {
					continue;
				}
				if ( lastByGid.get( actor.gid ) === actor ) republishedCount++;
				else if ( lastByGid.has( actor.gid ) ) rebuiltCount++;
			}
			clockShapedGids = frameClockShaped;
			frameClockShaped = new Set();
			lastSource = new Map( actors.map( actor => [ actor.gid, actor ] ) );
			lastResolved = new Map( actors.map( actor => [ actor.gid, clocked( actor, clocks ) ] ) );
			lastByGid = new Map( actors.map( actor => [ actor.gid, actor ] ) );
			published = [ ...actors.map( actor => clocked( actor, clocks ) ), ...portraits ];
			if (
				!sameRow( reused.update( actors, clocks ), createActorSnapshots().update( actors, clocks ) ) &&
				rowsDiffer < 0
			) {
				rowsDiffer = frame;
			}
		}
	} );
	const frames = [], errors = new Set(), broken = [];
	let retained = new Set();
	try {
		for ( ; frame < harness.frames; frame++ ) {
			published = [];
			const out = harness.step( frame );
			if ( out.reads.error !== null ) errors.add( out.reads.error );
			frames.push( JSON.stringify( out ) );
			// The harness records each call that changed the renderer's set.
			const calls = /** @type {{ retainCharacterModels?: string[][][] }} */ (out).retainCharacterModels;
			const handed = calls?.at( -1 );
			if ( handed ) retained = new Set( handed[0] );
			const gids = new Set( published.map( actor => actor.gid ) );
			const holders = new Map( published.map( actor => [ actor.gid, actor ] ) );
			const misplaced = published.find( actor => {
				const holder = actor.attachment?.basis === "bsr" ? holders.get( actor.attachment.gid ) : undefined;
				return holder?.animationLod && !holder.modelAnimation?.selected?.override &&
					actor.deferredParticle?.lodHidden !== holder.animationLod.fraction > PARTICLE_HIDDEN_FRACTION;
			} );
			const orphan = published.find( actor => actor.attachment && !gids.has( actor.attachment.gid ) ),
				unretained = published.find( actor => !retained.has( actor.model ) );
			if ( broken.length < 2 && orphan ) {
				broken.push( `frame ${frame}: ${orphan.gid} rides absent ${orphan.attachment.gid}` );
			}
			if ( broken.length < 2 && unretained ) broken.push( `frame ${frame}: ${unretained.model} not retained` );
			if ( broken.length < 2 && misplaced ) {
				broken.push( `frame ${frame}: particle ${misplaced.gid} hidden wrong` );
			}
		}
	} finally {
		harness.dispose();
	}
	return {
		frames,
		asked,
		skipped,
		errors: [ ...errors ],
		rowsDiffer,
		broken,
		copies: reused.stats(),
		clockShapedCount,
		firstClockShaped,
		entrylessMoved,
		firstEntryless,
		republished: republishedCount / Math.max( 1, republishedCount + rebuiltCount )
	};
}

/*
================
TestSceneSkippedWorkMatchesForced
================
*/
test("on the invented scene, skipped resolves, decides and actor builds present every frame as doing them all does", async () => {
	const always = () => true;
	const forced = await replay( { appearance: always, motion: always, record: always } ),
		production = await replay( PRESENTATION_DUE );
	assert.deepEqual( forced.errors, [] );
	assert.deepEqual( forced.skipped, { appearance: 0, motion: 0, record: 0 } );
	assert.equal( production.frames.length, forced.frames.length );
	for ( let i = 0; i < forced.frames.length; i++ ) {
		assert.equal( production.frames[i], forced.frames[i], `frame ${i}` );
	}
	for ( const run of [ forced, production ] ) {
		assert.equal( run.rowsDiffer, -1, `renderer rows differ from frame ${run.rowsDiffer}` );
		assert.deepEqual( run.broken, [] );
	}
	assert.equal(
		production.clockShapedCount,
		0,
		`a producer built a copy that differs only in clocks (${production.firstClockShaped})`
	);
	assert.equal(
		production.entrylessMoved,
		0,
		`a producer republished without an entry while its clocks moved (${production.firstEntryless})`
	);
	const { copies, clockCopies } = production.copies;
	assert.ok(
		clockCopies > (copies + clockCopies) * CLOCK_COPY_SHARE,
		`${clockCopies} of ${copies + clockCopies} copied clocks only`
	);
	// A steady actor is the same object again, its clocks in the table
	// (actor-clock.ts); the forced run builds every actor every frame.
	assert.ok(
		production.republished >= STEADY_REPUBLISHED_SHARE,
		`${production.republished} of body publications republished the last object`
	);
	// The forced run builds every body each frame; only a body held while its
	// model loads (actor-appearance.ts) is its last object again.
	assert.ok( forced.republished < .001, `${forced.republished} of forced publications republished` );
	for ( const kind of RULES ) {
		assert.ok(
			production.skipped[kind] > production.asked[kind] * SKIPPED_SHARE,
			`${production.skipped[kind]} of ${production.asked[kind]} ${kind} rule answers skipped`
		);
	}
});
