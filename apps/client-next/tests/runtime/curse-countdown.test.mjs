/*
===========================================================================

curse-countdown.test.mjs - a Warlock's own curses run down on the target

The original keeps every gauge under the target's effects full. Port-only,
the local player's own curses show the time they have left: the packets go
through the real decoder (combat.ts) into the target window's viewer.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createCombat } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/combat/combat.ts"
);
const { buffViewerIcons, collectActiveBuffs, rebuildBuffViewer, skillLookup, targetBuffViewer } = await import(
	"../../src/engine/foundation/ui/buff-viewer.ts"
);
const { buffViewer } = await import( "../../src/engine/runtime/ui/frame/frame.ts" );

const LOCAL = 10, VICTIM = 20, OTHER_VICTIM = 21;
const BURN = 9105, BLESSING = 7;
const DURATION = 12000, LONGER = 3000, START = 100;
const CELL = 20;
const catalog = [
	{ id: BURN, name: "SKILL_EU_WARLOCK_DOTA_BURN_A_01", icon: "skill/europe/warlock_dota_burn_a.ddj" },
	{ id: BLESSING, name: "SKILL_EU_CLERIC_BLESSA_STR_A_01", icon: "skill/china/sword_smash_a.ddj" }
].map( row => ({
	...row,
	buffCancelInstance: true,
	group: row.id,
	level: 1,
	spCost: 0,
	targetRequired: false,
	trainable: true,
	cooldownMs: 0,
	masteries: [],
	prerequisites: []
}) );
const skill = skillLookup( catalog ), layout = targetBuffViewer();

/*
================
u32
================
*/
function u32( n ) {
	return [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 ];
}

/*
================
fixture

The public recipient half (B419, with its duration rider) and the caster's
private source half (B5ED), in the order the server sends them.
================
*/
function fixture() {
	const c = createCombat( () => undefined, () => undefined );
	c.references( catalog.map( row => ({
		id: row.id,
		status: false,
		effectRider: true,
		effectDurationMs: DURATION,
		hideDetectionBuff: true
	}) ) );
	c.cooldownReferences( LOCAL, catalog );
	let token = 100;
	return {
		curse( at, { id = BURN, target = VICTIM, own = true, longer = 0 } = {} ) {
			const source = token++, recipient = token++;
			c.receive(
				0xb419,
				Uint8Array.of( ...u32( target ), ...u32( id ), ...u32( recipient ), ...u32( longer ) ),
				at
			);
			if ( own ) c.receive( 0xb5ed, Uint8Array.of( ...u32( id ), ...u32( source ), ...u32( target ), 0, 0 ), at );
			return recipient;
		},
		icons( timeMs, target = VICTIM ) {
			const entries = collectActiveBuffs( c.state().attachedEffects, target, skill );
			return buffViewerIcons( layout, rebuildBuffViewer( layout, entries, 0, skill ), target, skill, { timeMs } );
		}
	};
}

test("the bar of an own curse runs down to empty", () => {
	const f = fixture();
	f.curse( START );
	assert.equal( f.icons( START )[0].fraction, 1 );
	assert.equal( f.icons( START + DURATION / 4 )[0].fraction, .75 );
	assert.equal( f.icons( START + DURATION )[0].fraction, 0 );
	// Only the server ends an effect: a late end leaves an empty bar.
	assert.equal( f.icons( START + 2 * DURATION )[0].fraction, 0 );
});

test("a curse a duration bonus makes longer counts its own time", () => {
	const f = fixture();
	f.curse( START, { longer: LONGER } );
	assert.equal( f.icons( START + (DURATION + LONGER) / 2 )[0].fraction, .5 );
});

test("another Warlock's curse, another skill and another window keep the full bar", () => {
	const f = fixture();
	f.curse( START, { own: false } );
	f.curse( START );
	f.curse( START, { id: BLESSING } );
	f.curse( START + DURATION / 2, { own: false } );
	const half = START + DURATION / 2;
	assert.deepEqual( f.icons( half ).map( icon => icon.fraction ), [ undefined, .5, undefined, undefined ] );
	assert.deepEqual( f.icons( undefined ).map( icon => icon.fraction ), Array( 4 ).fill( undefined ) );
});

test("own curses on two targets and a second one on the same target keep their own time", () => {
	const f = fixture();
	f.curse( START );
	f.curse( START + DURATION / 4 );
	f.curse( START + DURATION / 2, { target: OTHER_VICTIM } );
	const half = START + DURATION / 2;
	assert.deepEqual( f.icons( half ).map( icon => icon.fraction ), [ .5, .75 ] );
	assert.deepEqual( f.icons( half, OTHER_VICTIM ).map( icon => icon.fraction ), [ 1 ] );
});

test("the drawn bar shrinks inside its full frame", () => {
	const f = fixture();
	f.curse( START );
	const widths = timeMs => {
		/** @type {import("@/engine/contracts/ui").UiQuad[]} */
		const quads = [];
		const frame = /** @type {any} */ ({
			resources: { has: () => true },
			paths: [],
			controls: [],
			blocks: [],
			quads,
			white: [ 1, 1, 1, 1 ],
			full: [ 0, 0, 800, 600 ]
		});
		buffViewer( frame, { prefix: "target-buff:", icons: f.icons( timeMs ), ox: 0, oy: 0 } );
		return quads.filter( quad => /stateodd_time/.test( quad.texture ) ).map( quad => quad.rect[2] );
	};
	assert.deepEqual( widths( START ), [ CELL, CELL ] );
	assert.deepEqual( widths( START + DURATION / 2 ), [ CELL, CELL / 2 ] );
	assert.deepEqual( widths( START + DURATION ), [ CELL ] );
});
