/*
===========================================================================

item-cooldowns.test.mjs - tests for item-cooldowns.ts,
quickslot-cooldown.ts, inventory.ts, gameplay.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const p = await import( "../../src/engine/foundation/gameplay/item-cooldowns.ts" );
const { quickslotItemCooldownQuads, inventoryItemCooldownQuads } = await import(
	"../../src/engine/foundation/ui/quickslot-cooldown.ts"
);
const { createInventory } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/inventory/inventory.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const context = { country: 0, abnormal: 0 }, word = category => 0xec | (category << 11);
/*
================
fixture
================
*/
function fixture( quantity = 3 ) {
	return {
		inventorySlotCount: 45,
		equipmentSlotCount: 13,
		refItemSnapshot: [ 1, 2, 3, 4 ].map( id => ({
			refObjId: id,
			typeFlags: word( id === 4 ? 2 : id ),
			nativeFields: { itemParam2_2a0: 0, itemParam4_2a8: 0 }
		}) ),
		equipItems: [ 1, 2, 3, 4 ].map( id => ({ refObjId: id, slot: id + 12, body: [ id, 0, 0, 0, quantity, 0 ] }) )
	};
}
const receipt = ( slot, quantity, category ) => Uint8Array.of( 1, slot, quantity, 0, 0xec, category << 3 );
test("the server's reverse return wait shows on the reverse scroll alone", () => {
	const row = { category: 18, group: 0x102, startedAtMs: 0, durationMs: 120000 };
	const reverse = { typeFlags: 0x19ec, refObjId: 3795, tooltip: { fields: {} } };
	const town = { typeFlags: 0x09ec, refObjId: 61, tooltip: { fields: {} } };
	assert.equal( p.itemCooldown( [ row ], reverse, 119999 ), row );
	assert.equal( p.itemCooldown( [ row ], reverse, 120000 ), undefined );
	assert.equal( p.itemCooldown( [ row ], town, 1 ), undefined );
	assert.equal( p.itemCooldown( [ row ], 0x19ec, 1 ), undefined, "a use still goes out: the server says how long" );
});
test("native recovery receipt timings, abnormal bits and category boundaries", () => {
	for ( const country of [ 0, 1 ] ) {
		for ( const category of [ 1, 2, 3 ] ) {
			assert.equal( p.recoveryCooldownMs( category, {}, country, 0 ), country === 0 ? 1000 : 15000 );
			for ( const key of [ "itemParam2_2a0", "itemParam4_2a8" ] ) {
				assert.equal( p.recoveryCooldownMs( category, { [key]: 1 }, country, 0 ), 4000 );
			}
		}
	}
	assert.equal( p.recoveryCooldownMs( 1, {}, 0, 0x200000 ), 5000 );
	assert.equal( p.recoveryCooldownMs( 2, {}, 1, 0x400000 ), 19000 );
	assert.equal( p.recoveryCooldownMs( 1, {}, 0, 0x400000 ), 1000 );
	assert.equal( p.recoveryCooldownMs( 3, {}, 0, 0x600000 ), 1000 );
	assert.throws( () => p.recoveryCooldownMs( 2, {}, 3, 0 ) );
	for ( const type of [ 0x6c, 0xec, 0x9ec, 0x216c, 0x116e ] ) assert.equal( p.recoveryCategory( type ), null );
	assert.equal( p.recoveryCategory( 0x10ec ), 2 );
});
test("only a success answer starts a shared lane; a rejection never does, a repeat restarts it as 755E40", () => {
	const sent = [], owner = createInventory( f => sent.push( f ) );
	owner.bootstrap( fixture() );
	owner.use( 14, 100 );
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.receive( 0xb5bd, Uint8Array.of( 2, 91 ), 101, context );
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.use( 14, 200 );
	owner.receive( 0xb5bd, receipt( 14, 2, 2 ), 210, context );
	const snapshot = owner.state().itemCooldowns;
	assert.deepEqual( snapshot, [ { category: 2, startedAtMs: 210, durationMs: 1000 } ] );
	assert.equal( owner.use( 16, 1209 ), null );
	assert.equal( sent.length, 2, "another grade/slot cannot bypass lane" );
	// 755E40 applies every success answer: a repeat restarts the lane at its time.
	owner.receive( 0xb5bd, receipt( 14, 2, 2 ), 500, context );
	assert.deepEqual( owner.state().itemCooldowns, [ { category: 2, startedAtMs: 500, durationMs: 1000 } ] );
	assert.deepEqual(
		snapshot,
		[ { category: 2, startedAtMs: 210, durationMs: 1000 } ],
		"published arrays are immutable"
	);
	owner.use( 13, 500 );
	assert.equal( sent.length, 3, "HP is independent" );
	owner.receive( 0xb5bd, receipt( 13, 2, 1 ), 501, context );
	assert.equal( snapshot.length, 1, "published timer arrays are immutable" );
	assert.equal( owner.state().itemCooldowns.length, 2 );
	owner.use( 16, 1500 );
	assert.equal( sent.length, 4, "exact client deadline permits request" );
});
test("last stack removal preserves category timer; step expiry and clear invalidate it", () => {
	const owner = createInventory( () => {} );
	owner.bootstrap( fixture( 1 ) );
	owner.use( 14, 0 );
	owner.receive( 0xb5bd, receipt( 14, 0, 2 ), 10, context );
	assert.equal( owner.state().inventory.some( i => i.slot === 14 ), false );
	assert.equal( owner.use( 16, 1009 ), null );
	assert.equal( owner.step( 1009 ), false );
	assert.equal( owner.step( 1010 ), true );
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.use( 16, 1010 );
	owner.receive( 0xb5bd, receipt( 16, 0, 2 ), 1011, context );
	owner.clear();
	assert.deepEqual( owner.state().itemCooldowns, [] );
	owner.bootstrap( fixture() );
	assert.deepEqual( owner.state().itemCooldowns, [] );
});
test("invalid recovery context fails before inventory/timer mutation", () => {
	const owner = createInventory( () => {} );
	owner.bootstrap( fixture() );
	const before = owner.state().inventory;
	assert.throws( () => owner.receive( 0xb5bd, receipt( 14, 2, 2 ), 0 ), /country/ );
	assert.equal( owner.state().inventory, before );
	assert.deepEqual( owner.state().itemCooldowns, [] );
});
test("native item atlas animates with countdown, no skill flash at expiry", () => {
	const rows = [ { category: 2, startedAtMs: 100, durationMs: 1000 } ],
		r = [ 10, 20, 32, 32 ],
		clip = [ 0, 0, 100, 100 ];
	const start = quickslotItemCooldownQuads( rows, 0x10ec, 100, r, clip );
	assert.deepEqual( start[0].uv, [ 0, 0, 1 / 16, 1 / 16 ] );
	assert.ok( start[1].texture.endsWith( "cool_time_1.texture" ) );
	const half = quickslotItemCooldownQuads( rows, 0x10ec, 600, r, clip );
	assert.deepEqual( half[0].uv, [ 7 / 16, 7 / 16, 1 / 16, 1 / 16 ] );
	assert.ok( half[1].texture.endsWith( "cool_time_0.texture" ) );
	assert.deepEqual( quickslotItemCooldownQuads( rows, 0x8ec, 600, r, clip ), [] );
	assert.deepEqual( quickslotItemCooldownQuads( rows, 0x10ec, 1100, r, clip ), [] );
	assert.deepEqual( quickslotItemCooldownQuads( rows, 0x10ec, 1200, r, clip ), [] );
});
test("gameplay publishes receipt timers and automatic use observes the same owner gate", () => {
	const sent = [],
		g = createGameplay( f => sent.push( f ) ),
		local = { gid: 1, countryByte9c: 0, regionId: 257, x: 0, y: 0, z: 0, heading: 0, appearanceState: [ 1, 0, 0 ] };
	g.bootstrap( {
		...fixture(),
		character: {
			hp: 100,
			mp: 10,
			maxHp: 100,
			maxMp: 100,
			autoPotion: { hp: 0x3211, mp: 0xb211, cure: 0x13, timing: 0x81 },
			quickSlots: [ { slot: 1, kind: 0x46, payload: 1 } ]
		}
	} );
	g.worldReady();
	g.seed( local );
	g.receive( { opcode: 0x33a6, payload: Uint8Array.of( 1, 0, 0, 0, 0, 0, 2, 10, 0, 0, 0 ) }, 0 );
	g.step( 0, local );
	assert.equal( sent.length, 1 );
	g.receive( { opcode: 0xb5bd, payload: receipt( 14, 2, 2 ) }, 10 );
	assert.deepEqual( defined( g.take() ).itemCooldowns, [ { category: 2, startedAtMs: 10, durationMs: 1000 } ] );
	for ( let now = 100; now <= 1000; now += 100 ) g.step( now, local );
	assert.equal( sent.length, 1, "auto-potion cannot spam requests while icon is active" );
	g.step( 1100, local );
	assert.equal( sent.length, 2 );
	g.reset();
	assert.deepEqual( defined( g.take() ).itemCooldowns, [] );
	g.dispose();
});

test("inventory shares category sweep and expiry but native countdown digits are quickslot-only", () => {
	const rows = [ { category: 2, startedAtMs: 100, durationMs: 1000 } ],
		r = [ 10, 20, 32, 32 ],
		clip = [ 0, 0, 100, 100 ];
	for ( const now of [ 100, 101, 400, 600, 1099 ] ) {
		const bag = inventoryItemCooldownQuads( rows, 0x10ec, now, r, clip ),
			bar = quickslotItemCooldownQuads( rows, 0x10ec, now, r, clip );
		assert.equal( bag.length, 1 );
		assert.deepEqual( bag[0], bar[0] );
		assert.ok( bar.length > 1 );
	}
	for ( const now of [ 1100, 1101, 1200 ] ) {
		assert.deepEqual( inventoryItemCooldownQuads( rows, 0x10ec, now, r, clip ), [] );
	}
	assert.deepEqual( inventoryItemCooldownQuads( rows, 0x8ec, 600, r, clip ), [], "MP cooldown does not shade HP" );
	assert.deepEqual( inventoryItemCooldownQuads( [], 0x10ec, 600, r, clip ), [] );
});

test("every companion and cure category starts on success and blocks only its lane", () => {
	const families = [
		[ 1, 4, 4, 1000 ],
		[ 1, 5, 5, 1000 ],
		[ 1, 7, 6, 1000 ],
		[ 1, 9, 7, 1000 ],
		[ 2, 1, 13, 20000 ],
		[ 2, 6, 14, 1000 ],
		[ 2, 7, 15, 1000 ]
	];
	for ( const [group, subtype, category, durationMs] of families ) {
		const tid = 0x6c | group << 7 | subtype << 11;
		assert.equal( p.potionCategory( tid ), category );
		for ( const country of [ 0, 1 ] ) {
			assert.equal( p.potionCooldownMs( category, {}, country, 0x600000 ), durationMs );
		}
		const owner = createInventory( () => {} );
		owner.bootstrap( {
			refItemSnapshot: [ { refObjId: 1, typeFlags: tid } ],
			equipItems: [ { refObjId: 1, slot: 13, body: [ 1, 0, 0, 0, 3, 0 ] } ]
		} );
		owner.receive( 0xb5bd, Uint8Array.of( 1, 13, 2, 0, tid & 255, tid >>> 8 ), 100, context );
		assert.deepEqual( owner.state().itemCooldowns, [ { category, startedAtMs: 100, durationMs } ] );
		assert.equal( owner.use( 13, 100 + durationMs - 1 ), null );
		assert.equal( p.itemCooldown( owner.state().itemCooldowns, tid, 100 + durationMs ), undefined );
		assert.equal( p.itemCooldown( owner.state().itemCooldowns, word( 1 ), 100 ), undefined );
	}
	for ( const subtype of [ 0, 6, 8, 10, 31 ] ) assert.equal( p.potionCategory( word( subtype ) ), null );
});

test("an unspent answer (an unlimited potion) settles once and never bypasses the cooldown", () => {
	const owner = createInventory( () => {} );
	owner.bootstrap( fixture() );
	owner.use( 14, 0 );
	// The count stays 3: 755E40 sets what the server reports.
	owner.receive( 0xb5bd, receipt( 14, 3, 2 ), 10, context );
	assert.equal( owner.state().inventory.find( item => item.slot === 14 )?.quantity, 3 );
	assert.equal( owner.state().inventoryPending, false );
	assert.deepEqual( owner.state().itemCooldowns, [ { category: 2, startedAtMs: 10, durationMs: 1000 } ] );
	assert.equal( owner.use( 14, 1009 ), null );
	// A repeat is applied as 755E40 does: same count, the lane restarts.
	owner.receive( 0xb5bd, receipt( 14, 3, 2 ), 500, context );
	assert.equal( owner.state().inventory.find( item => item.slot === 14 )?.quantity, 3 );
	assert.deepEqual( owner.state().itemCooldowns, [ { category: 2, startedAtMs: 500, durationMs: 1000 } ] );
});

for ( const group of [ 0, 242 ] ) {
	test(`authored cooldown ${group ? "group" : "reference"} survives last-stack removal and drives both icons`, () => {
		const owner = createInventory( () => {} );
		const data = fixture( 1 );
		data.refItemSnapshot = data.refItemSnapshot.map( ref => ({
			...ref,
			typeFlags: word( 10 ),
			nativeFields: { useCooldownDuration528: 600000, useCooldownGroup524: group }
		}) );
		owner.bootstrap( data );
		const first = owner.state().inventory[0], other = owner.state().inventory[1];
		owner.use( 13, 100, { targetGid: 7 } );
		owner.receive( 0xb5bd, receipt( 13, 0, 10 ), 100, context );
		const rows = owner.state().itemCooldowns;
		assert.equal( p.itemCooldown( rows, first, 100 )?.durationMs, 600000 );
		assert.equal( !!p.itemCooldown( rows, other, 100 ), !!group );
		assert.equal( owner.state().inventory.some( row => row.slot === 13 ), false );
		assert.equal( p.itemCooldown( rows, first, 600100 ), undefined );
		const rect = [ 0, 0, 32, 32 ];
		assert.ok( quickslotItemCooldownQuads( rows, first, 100, rect, rect ).length > 1 );
		assert.equal( inventoryItemCooldownQuads( rows, first, 100, rect, rect ).length, 1 );
		// 6961B0's recovery-family branch has no category for structure repair.
		assert.equal( p.itemCooldown( rows, word( 10 ), 100 ), undefined );
		owner.clear();
		assert.deepEqual( owner.state().itemCooldowns, [] );
	});
}

/*
================
Timed job (2,4) drives every guild-soldier scroll's category independently.
================
*/
test("mercenary cooldown restores remaining time and replaces its category", () => {
	const owner = createInventory();
	owner.bootstrap( fixture() );
	const state = seconds => {
		const payload = new Uint8Array( 6 );
		payload[0] = 2;
		payload[1] = 4;
		new DataView( payload.buffer ).setInt32( 2, seconds, true );
		return payload;
	};
	owner.receive( 0x3792, state( 1200 ), 100, context );
	let rows = owner.state().itemCooldowns;
	assert.equal( rows.length, 1 );
	assert.equal( p.itemCooldown( rows, 0xe6c, 101 )?.category, 30 );
	assert.equal( p.itemCooldown( rows, word( 1 ), 101 ), undefined );
	owner.receive( 0x3792, state( 30 ), 200, context );
	rows = owner.state().itemCooldowns;
	assert.equal( rows.length, 1 );
	assert.ok( p.itemCooldown( rows, 0xe6c, 30199 ) );
	assert.equal( p.itemCooldown( rows, 0xe6c, 30200 ), undefined );
	owner.receive( 0x3792, state( 0 ), 201, context );
	owner.receive( 0x3792, state( -1 ), 202, context );
	assert.deepEqual( owner.state().itemCooldowns, rows );
	assert.throws( () => owner.receive( 0x3792, state( 30 ).slice( 0, 5 ), 203, context ), /guild soldier cooldown/ );
});

test("a spent count-job charge starts the authored cooldown group on the shared lane", () => {
	const owner = createInventory( () => {} ), fields = { useCooldownGroup524: 201, useCooldownDuration528: 1200000 };
	owner.bootstrap( fixture() );
	owner.references( [ { refObjId: 77, typeFlags: 0x40ec, name: "Energy", tooltip: { fields } } ] );
	owner.startAuthoredCooldown( 77, 500 );
	assert.deepEqual( owner.state().itemCooldowns, [
		{ category: 18, group: 201, refObjId: 77, startedAtMs: 500, durationMs: 1200000 }
	] );
	owner.startAuthoredCooldown( 77, 900 );
	assert.equal( owner.state().itemCooldowns.length, 1, "a repeat restarts the group, never stacks" );
	owner.startAuthoredCooldown( 1, 900 );
	assert.equal( owner.state().itemCooldowns.length, 1, "a reference without an authored cooldown starts nothing" );
});

test("a world entry restores the item groups still cooling down, with the authored sweep", () => {
	const owner = createInventory( () => {} );
	const snapshot = fixture();
	snapshot.refItemSnapshot.push( {
		refObjId: 77,
		typeFlags: 0x40ec,
		nativeFields: { useCooldownGroup524: 201, useCooldownDuration528: 1200000 }
	} );
	owner.bootstrap( {
		...snapshot,
		itemCooldowns: [ { group: 201, remainingMs: 300000 }, { group: 5, remainingMs: 0 } ]
	}, 1000 );
	assert.deepEqual( owner.state().itemCooldowns, [
		{ category: 18, group: 201, startedAtMs: 1000 - 900000, durationMs: 1200000 }
	] );
	// A group whose duration no reference names sweeps over the time left.
	owner.bootstrap( { ...fixture(), itemCooldowns: [ { group: 9, remainingMs: 4000 } ] }, 50 );
	assert.deepEqual( owner.state().itemCooldowns, [ { category: 18, group: 9, startedAtMs: 50, durationMs: 4000 } ] );
	// An entry without the field starts clean, as before.
	owner.bootstrap( fixture(), 60 );
	assert.deepEqual( owner.state().itemCooldowns, [] );
});

test("a world entry restores a group-0 cooldown on its own reference only (#5326)", () => {
	const owner = createInventory( () => {} );
	const snapshot = fixture( 1 );
	snapshot.refItemSnapshot = snapshot.refItemSnapshot.map( ref => ({
		...ref,
		typeFlags: word( 10 ),
		nativeFields: { useCooldownGroup524: 0, useCooldownDuration528: 1800000 }
	}) );
	owner.bootstrap( {
		...snapshot,
		itemCooldowns: [ { group: 0, refObjId: 1, remainingMs: 600000 }, { group: 0, remainingMs: 5000 } ]
	}, 2000000 );
	const rows = owner.state().itemCooldowns, [first, other] = owner.state().inventory;
	assert.deepEqual( rows, [
		{ category: 18, group: 0, refObjId: 1, startedAtMs: 2000000 - 1200000, durationMs: 1800000 }
	], "a group-0 row without a reference holds no item and is skipped" );
	assert.equal( p.itemCooldown( rows, first, 2000000 )?.durationMs, 1800000 );
	assert.equal( p.itemCooldown( rows, other, 2000000 ), undefined );
	assert.equal( p.itemCooldown( rows, first, 2600000 ), undefined );
});
