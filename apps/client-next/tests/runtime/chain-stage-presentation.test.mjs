/*
===========================================================================

chain-stage-presentation.test.mjs - chain numbers land on the drawn swing

A chain cast plays one authored clip; the server paces its stages at the
action times and the client holds each stage's numbers to the clip's hit
keys. These drives pin the contract under the live conditions of #5163:
the server's emissions are percent-scaled with the caster's action rate,
early arrivals are held to their key, and a burst that lands after a key
flushes at arrival (the native pipeline's rule) - never before the key.

===========================================================================
*/
import { strict as assert } from "node:assert";
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";

async function load( file ) {
	return import( sourceFileUrl( file ).href );
}
const { advanceAction } = await load( "src/engine/foundation/animation/action-schedule.ts" );
const { appendCastResults } = await load( "src/engine/foundation/gameplay/cast-results.ts" );
const { createDamageFeedback } = await load( "src/engine/runtime/characters/damage-feedback.ts" );

// Chain A root clip (sword state 27): 2033 ms with hit keys at these cursors.
const KEY_CURSORS_MS = [ 211, 428, 1038 ];
const DEFINITION = {
	durationMs: 2033,
	trackEvents: KEY_CURSORS_MS.map( cursorMs => ({ cursorMs, eventCode: 1, param0: 0, param1: 0 }) ),
	soundEvents: [],
	timeWarpCurve: { scale: 0, records: [] }
};
const MARKS_MS = [ 0, 428, 1040 ];
const ONE_WAY_MS = 50;
const FRAME_MS = 1000 / 60;
const FRAME_SECONDS = FRAME_MS / 1000;

// First 100 ms server tick at or after a simulation-ms timestamp, phase 37.
function tickCeil( ms ) {
	return Math.ceil( (ms - 37) / 100 ) * 100 + 37;
}

function frameTimes( gapAt = {} ) {
	const out = [];
	let t = 0;
	for ( let i = 0; i < 400 && t < 3200; i++ ) {
		out.push( t / 1000 );
		t += gapAt[i] ?? FRAME_MS;
	}
	return out;
}

function drive( emissionSeconds, rate = 1, gapAt = {} ) {
	const clock = {
		caster: 7,
		started: 0,
		previous: 0,
		inputActionStamped: undefined,
		phases: [ null, null, { clip: "native:sword:27", definition: DEFINITION } ],
		phase: 0,
		entered: false,
		motionStarted: undefined,
		motionTime: undefined,
		actionSkillIndex: undefined,
		animationRate: rate,
		phaseRate: undefined,
		phaseSuperseded: undefined,
		shotAt: undefined,
		terminal: undefined
	};
	const feedback = createDamageFeedback();
	const index = ( _skill, _phase, event ) => event - 1;
	let cast = {
		token: 1,
		caster: 7,
		target: 99,
		skill: 6,
		damage: 0,
		fatal: false,
		castIsBasic: false,
		receivedAtMs: 0
	};
	const rows = [ {}, {}, {} ];
	for ( const now of frameTimes( gapAt ) ) {
		for ( let s = 0; s < 3; s++ ) {
			if ( emissionSeconds[s] !== undefined && now >= emissionSeconds[s] && !rows[s].emitted ) {
				rows[s].emitted = true;
				cast = appendCastResults( cast, [ {
					target: 99,
					impacts: [ { damage: 1234, fatal: false, flags: 0, secondaryAmount: 0 } ]
				} ], 1 );
			}
		}
		const { events } = advanceAction( clock, now );
		const triggers = events.filter( e => e.event > 0 ).map( e => ({
			cast,
			phase: e.phase,
			event: e.event,
			at: e.at,
			target: 99
		}) );
		for ( const trigger of triggers ) {
			rows[trigger.event - 1].keyAt = trigger.at;
		}
		for ( const span of feedback.take( [ cast ], triggers, index, now, undefined ) ) {
			const stage = span.impact?.stage;
			if ( stage !== undefined && rows[stage] && rows[stage].numberAt === undefined ) {
				rows[stage].numberAt = now;
			}
		}
	}
	return rows;
}

function assertOnSwing( rows, label ) {
	for ( const [i, row] of rows.entries() ) {
		assert.ok(
			row.keyAt !== undefined && row.numberAt !== undefined,
			`${label} stage ${i + 1} missing key or number`
		);
		assert.ok( row.numberAt >= row.keyAt - 1e-9, `${label} stage ${i + 1} number precedes its drawn key` );
		assert.ok(
			row.numberAt - row.keyAt <= FRAME_SECONDS + 1e-9,
			`${label} stage ${i + 1} number lands ${
				((row.numberAt - row.keyAt) * 1000).toFixed( 0 )
			} ms after its drawn key`
		);
	}
}

test("chain stages land on the swing at normal speed", () => {
	const emissions = MARKS_MS.map( m => tickCeil( m ) / 1000 + ONE_WAY_MS / 1000 );
	assertOnSwing( drive( emissions ), "baseline" );
});

test("percent-scaled stage pacing keeps a sped chain on the swing", () => {
	// Rate 1.25 (percent 80): the server emits at the marks scaled by 0.8,
	// matching the clip the client plays at the same rate.
	const emissions = MARKS_MS.map( m => tickCeil( m * 0.8 ) / 1000 + ONE_WAY_MS / 1000 );
	assertOnSwing( drive( emissions, 1.25 ), "sped" );
});

test("percent-scaled stage pacing keeps a slowed chain on the swing", () => {
	const emissions = MARKS_MS.map( m => tickCeil( m * 1.25 ) / 1000 + ONE_WAY_MS / 1000 );
	assertOnSwing( drive( emissions, 0.8 ), "slowed" );
});

test("a burst landing after a key flushes at arrival and never early", () => {
	const emissions = [ tickCeil( 0 ) / 1000 + 0.05, 1.09, 1.09 ];
	const rows = drive( emissions );
	assert.equal( rows[0].numberAt !== undefined && rows[0].numberAt - rows[0].keyAt <= FRAME_SECONDS + 1e-9, true );
	// Stage 2's packet lands at 1.09 s, after its 0.628 s key: the number
	// shows on the first frame at or after arrival, not before the key.
	assert.ok(
		rows[1].numberAt >= 1.09 - 1e-9 && rows[1].numberAt <= 1.09 + FRAME_SECONDS + 1e-9,
		`burst stage 2 flushed at ${rows[1].numberAt}`
	);
	assert.ok( rows[1].numberAt >= rows[1].keyAt, "burst number precedes its key" );
	// Stage 3 still lands on its own swing.
	assert.ok( rows[2].numberAt - rows[2].keyAt <= FRAME_SECONDS + 1e-9, "burst stage 3 off its swing" );
});
