/*
===========================================================================

warlock-dot-buff-board.test.mjs - outgoing DoTs through the real packet decoder and board

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { createCombat } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/combat/combat.ts"
);
const { buffBoard } = await import( "../../src/engine/foundation/ui/buff-board.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );

const LOCAL = 10, VICTIM = 20, OTHER_VICTIM = 21;
const BURN = 9105, POISON = 9152, BUFF = 7;
const BURN_TOKEN = 100, POISON_TOKEN = 101, OTHER_TOKEN = 102, BUFF_TOKEN = 103, RECIPIENT_TOKEN = 104;
const START = 100, END = 12100;
const catalog = [
	{ id: BURN, name: "SKILL_EU_WARLOCK_DOTA_BURN_A_01", icon: "skill/europe/warlock_dota_burn_a.ddj" },
	{ id: POISON, name: "SKILL_EU_WARLOCK_DOTA_POISON_A_01", icon: "skill/europe/warlock_dota_poison_a.ddj" },
	{ id: BUFF, name: "Buff", icon: "skill/china/sword_smash_a.ddj", buffCancel: /** @type {const} */ ("direct") }
].map( row => ({
	...row,
	group: row.id,
	level: 1,
	spCost: 0,
	targetRequired: false,
	trainable: true,
	cooldownMs: 0,
	masteries: [],
	prerequisites: []
}) );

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

Use the private source half (B5ED), public recipient half (B419), and
counted teardown (B6A0), not a manually constructed list of icons.
================
*/
function fixture() {
	const c = createCombat( () => undefined, () => undefined );
	c.references( catalog.map( row => ({
		id: row.id,
		status: false,
		effectRider: row.id === BURN,
		hideDetectionBuff: row.id !== BUFF
	}) ) );
	c.cooldownReferences( LOCAL, catalog );
	return {
		apply( skill, token, target ) {
			c.receive( 0xb5ed, Uint8Array.of( ...u32( skill ), ...u32( token ), ...u32( target ), 0, 0 ), START );
		},
		recipient( skill, token, gid ) {
			// The published Burn row sends a zero duration rider in the recipient half.
			const rider = skill === BURN ? u32( 0 ) : [];
			c.receive( 0xb419, Uint8Array.of( ...u32( gid ), ...u32( skill ), ...u32( token ), ...rider ), START );
		},
		end( at, ...tokens ) {
			c.receive( 0xb6a0, Uint8Array.of( tokens.length, ...tokens.flatMap( u32 ) ), at );
		},
		icons( at, enabled ) {
			return buffBoard(
				{ ...c.state(), localGid: LOCAL, skillCatalog: catalog },
				at,
				undefined,
				undefined,
				undefined,
				undefined,
				enabled
			);
		}
	};
}

test("outgoing Warlock DoT shows one non-cancellable icon after the server attaches it", () => {
	const f = fixture();
	f.recipient( BURN, RECIPIENT_TOKEN, VICTIM );
	assert.deepEqual( f.icons( START, true ), [] );
	f.apply( BURN, BURN_TOKEN, VICTIM );
	assert.deepEqual( f.icons( START, false ), [] );
	const [icon] = f.icons( START, true );
	assert.ok( icon );
	assert.match( icon.path, /warlock_dota_burn_a/ );
	assert.equal( icon.cancel, undefined );
	assert.equal( icon.fraction, null, "source frame has no duration for this skill" );
});

test("two DoTs on one target and the same skill on another target have independent lifetimes", () => {
	const f = fixture();
	f.apply( BURN, BURN_TOKEN, VICTIM );
	f.apply( POISON, POISON_TOKEN, VICTIM );
	assert.equal( f.icons( START, true ).length, 2 );
	f.apply( BURN, OTHER_TOKEN, OTHER_VICTIM );
	assert.equal( new Set( f.icons( START, true ).map( icon => icon.id ) ).size, 3 );
	// The server sends both effect halves on a kill, just as on expiry.
	f.end( END - 1, BURN_TOKEN, POISON_TOKEN, RECIPIENT_TOKEN );
	assert.deepEqual(
		f.icons( END - 1, true ).map( icon => icon.helpSource?.kind === "effect" && icon.helpSource.token ),
		[ OTHER_TOKEN ]
	);
	f.end( END, OTHER_TOKEN );
	assert.deepEqual( f.icons( END, true ), [] );
});

test("the option defaults off and existing buff rows are unchanged with either setting", () => {
	assert.equal( experimentalOptions( {} ).warlockDotIcons, false );
	assert.equal( experimentalOptions( { warlockDotIcons: true } ).warlockDotIcons, true );
	const f = fixture();
	f.recipient( BUFF, BUFF_TOKEN, LOCAL );
	const before = f.icons( START, false );
	assert.equal( before.length, 1 );
	assert.equal( before[0]?.cancel?.mode, "direct" );
	f.apply( BURN, BURN_TOKEN, VICTIM );
	assert.deepEqual( f.icons( START, true )[0], before[0] );
	f.end( END, BURN_TOKEN );
	assert.deepEqual( f.icons( END, true ), before );
});
