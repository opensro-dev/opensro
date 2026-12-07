/*
===========================================================================

siege-manual.test.mjs - the barricade and camp manuals' judgement and use

A siege manual's use is judged locally (CIFInventory 5608B0): the war,
the guild side, then the sites of the manual's kind within Range less
5.0. A judged use stands a preview on each site and sends nothing; a click
on a preview sends 0x75BD with {u32 fortress, u32 zone} (696F8A), and a
refusal shows as its 0xB5BD answer would.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { siegeManualPlan, siegePreviewGid } = await import(
	"../../src/engine/foundation/gameplay/siege-manual.ts"
);
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);

// The fortress world row (gameworlddata id 2), its fortress (siegefortress
// id 1) and two guilds: the holder and an attacker.
const WORLD = { id: 2, code: "FORTRESS_JANGAN", world: "INS_FORT_JA" };
const JANGAN = 1, HOLDER = { id: 50, name: "Keepers" }, ATTACKER = { id: 60, name: "Raiders" };
const REGION = 17733;
const HQ_SITE = 19558, CAMP = 19559, BARRICADE_05 = 22572;

/*
================
fortressState

At war in Jangan when war is true; the holder's guild is the war row's name.
================
*/
function fortressState( war = true, registered = [] ) {
	return {
		worldId: 0x10000 | WORLD.id,
		worlds: [ WORLD ],
		fortresses: [ { id: JANGAN, code: WORLD.code } ],
		wars: [ { id: JANGAN, name: HOLDER.name, flags: war ? 1 : 0 } ],
		registered,
		listId: 0
	};
}

/*
================
zone
================
*/
function zone( id, type, defaultStructure, x, world = WORLD.world ) {
	return { id, codeName: "Z" + id, type, world, defaultStructure, regionId: REGION, x, y: 0, z: 0 };
}

const ZONES = [
	zone( 109, "BARRICADE", "STRUCTURE_BARRICADE_05", 100 ),
	zone( 110, "BARRICADE", "STRUCTURE_BARRICADE_05", 900 ),
	zone( 120, "HEADQUARTERS", "STRUCTURE_HEADQUARTERS_00", 200 ),
	zone( 121, "HEADQUARTERS", "STRUCTURE_HEADQUARTERS_00", 300, "INS_FORT_BJ" )
];
/*
================
structure

A fortress map structure row; the manuals read only its codename and
upgrade targets.
================
*/
function structure( codeName, upgrades ) {
	const fields = { name: codeName, icon: "", level: 0, maxHp: 0, defence: 0, skill: 0, costRepair: 0, costRevive: 0 };
	return { ...fields, codeName, requiredLevel: 0, upgradeGold: 0, upgradeGuildPoints: 0, upgrades };
}

const STRUCTURES = new Map( [
	[ HQ_SITE, structure( "STRUCTURE_HEADQUARTERS_00", [ CAMP ] ) ],
	[ CAMP, structure( "STRUCTURE_HEADQUARTERS_01", [] ) ],
	[ BARRICADE_05, structure( "STRUCTURE_BARRICADE_05", null ) ]
] );
const POSE = { regionId: REGION, x: 0, y: 0, z: 0 };

/*
================
plan
================
*/
function plan( kind, overrides = {} ) {
	return siegeManualPlan( {
		kind,
		fortress: fortressState(),
		guild: kind === "barricade" ? HOLDER : ATTACKER,
		zones: ZONES,
		structures: STRUCTURES,
		pose: POSE,
		range: 300,
		...overrides
	} );
}

test("the manuals refuse in the native order before any site is searched", () => {
	assert.deepEqual( plan( "camp", { fortress: fortressState( false ) } ), { refusal: 0xe2 } );
	assert.deepEqual( plan( "camp", { fortress: fortressState( true, [ ATTACKER.id ] ) } ), { refusal: 0xe3 } );
	assert.deepEqual( plan( "barricade", { guild: ATTACKER } ), { refusal: 0xe4 } );
	assert.deepEqual( plan( "barricade", { guild: undefined } ), { refusal: 0xe4 } );
	assert.deepEqual( plan( "camp", { range: 100 } ), { refusal: 0xd8 } );
});

test("a manual's sites are its kind in the player's fortress, within Range less 5", () => {
	// Range 300 reaches 295: the barricade at 100 only; 900 is out.
	assert.deepEqual( plan( "barricade" ), {
		fortress: JANGAN,
		sites: [ { zone: 109, refObjId: BARRICADE_05, regionId: REGION, x: 100, y: 0, z: 0 } ]
	} );
	// The camp site shows the camp it becomes; the other fortress's site is not offered.
	assert.deepEqual( plan( "camp" ), {
		fortress: JANGAN,
		sites: [ { zone: 120, refObjId: CAMP, regionId: REGION, x: 200, y: 0, z: 0 } ]
	} );
	// The boundary is inclusive: 205 reaches exactly 200.
	assert.equal( /** @type {any} */ (plan( "camp", { range: 205 } )).sites.length, 1 );
	assert.deepEqual( plan( "camp", { range: 204 } ), { refusal: 0xd8 } );
});

// The manual's type word (3/3/3/8) and reference.
const MANUAL_FLAGS = 3 << 2 | 3 << 5 | 3 << 7 | 8 << 11;
const MANUAL = 33000;

/*
================
itemBody
================
*/
function itemBody( refObjId, quantity ) {
	const body = Buffer.alloc( 6 );
	body.writeUInt32LE( refObjId );
	body.writeUInt16LE( quantity, 4 );
	return [ ...body ];
}

/*
================
fixture

A gameplay owner holding one manual in slot 13, its previews recorded.
================
*/
function fixture() {
	const sent = [], placed = [], removed = [];
	const game = createGameplay( frame => sent.push( frame ) );
	game.bindReferences( {
		country: () => undefined,
		playerModels: () => [],
		item: () => undefined,
		monster: () => undefined,
		npcs: () => [],
		placePreview: ( gid, refObjId, at ) => {
			placed.push( { gid, refObjId, zone: at.zone } );
			return true;
		},
		removePreview: gid => removed.push( gid )
	} );
	game.bootstrap( {
		simulationProtocolVersion: 1,
		refItemSnapshot: [ { refObjId: MANUAL, typeFlags: MANUAL_FLAGS } ],
		equipItems: [ { slot: 13, refObjId: MANUAL, body: itemBody( MANUAL, 3 ) } ]
	} );
	game.seed( {
		regionId: DUNGEON,
		x: 100,
		y: 0,
		z: 100,
		gid: 1,
		refObjId: 1,
		heading: 0,
		kind: "local-player",
		name: "Siege",
		countryByte9c: 0
	} );
	game.command(
		{ kind: "navigation", regionId: DUNGEON, bundle: { regionId: DUNGEON, complete: true, objects: [] } },
		0,
		undefined
	);
	game.take();
	sent.length = 0;
	return { game, sent, placed, removed };
}

// A dungeon region whose navigation admits the cheap resident-only product,
// and a pick ray into it (summon-flower.test.mjs).
const DUNGEON = 0x8006;
const GROUND_QUERY = { originRegion: DUNGEON, ray: { start: [ 0, 100, 0 ], delta: [ 1000, 0, 0 ] }, terrainDepth: 0.5 };
const SITE = { zone: 115, refObjId: CAMP, regionId: REGION, x: 10, y: 0, z: 10 };

test("a judged manual stands its previews and a preview click sends {fortress, zone}", () => {
	const { game, sent, placed, removed } = fixture();
	assert.equal(
		game.command( { kind: "item-use", slot: 13, siegePlan: { fortress: JANGAN, sites: [ SITE ] } }, 0, undefined ),
		null
	);
	assert.equal( sent.length, 0, "the manual's activation sent a use" );
	const gid = siegePreviewGid( SITE.zone );
	assert.deepEqual( placed, [ { gid, refObjId: CAMP, zone: SITE.zone } ] );
	game.command( { kind: "select", gid }, 0, undefined );
	assert.equal( sent.length, 1 );
	assert.equal( sent[0].opcode, 0x75bd );
	// [u8 slot][u16 type][u32 fortress][u32 zone]
	assert.deepEqual( [ ...sent[0].payload ], [
		13,
		MANUAL_FLAGS & 0xff,
		MANUAL_FLAGS >>> 8,
		...[ JANGAN, 0, 0, 0 ],
		...[ SITE.zone, 0, 0, 0 ]
	] );
	assert.deepEqual( removed, [ gid ], "the previews outlived the pick" );
});

test("a ground click takes the previews down and sends nothing", () => {
	const { game, sent, removed } = fixture();
	game.command( { kind: "item-use", slot: 13, siegePlan: { fortress: JANGAN, sites: [ SITE ] } }, 0, undefined );
	game.command( { kind: "ground-move", query: GROUND_QUERY }, 0, undefined );
	assert.deepEqual( removed, [ siegePreviewGid( SITE.zone ) ] );
	assert.equal( sent.filter( frame => frame.opcode === 0x75bd ).length, 0 );
});

test("a refused manual shows its native line and stands nothing", () => {
	const { game, sent, placed } = fixture();
	game.command( { kind: "item-use", slot: 13, siegePlan: { refusal: 0xe2 } }, 0, undefined );
	assert.equal( sent.length, 0 );
	assert.deepEqual( placed, [] );
	const notices = game.take()?.notices ?? [];
	assert.equal( notices.at( -1 )?.key, "UIIT_STT_FORT_ITEMUSE_ERROR_FORTPERIOD" );
});

test("a click on any other entity takes the previews down and sends no use", () => {
	const { game, sent, removed } = fixture();
	game.command( { kind: "item-use", slot: 13, siegePlan: { fortress: JANGAN, sites: [ SITE ] } }, 0, undefined );
	const gid = siegePreviewGid( SITE.zone );
	// 698A05: a pick that is not a preview clears the previews and the
	// ground targeting mode before the click's own select.
	const camp = {
		gid: 77,
		refObjId: CAMP,
		kind: "structure",
		name: "",
		regionId: DUNGEON,
		x: 10,
		y: 0,
		z: 10,
		heading: 0
	};
	game.command( { kind: "select", gid: camp.gid, world: true }, 0, camp );
	assert.deepEqual( removed, [ gid ], "the previews outlived a click on another entity" );
	assert.equal(
		sent.filter( frame => frame.opcode === 0x75bd ).length,
		0,
		"a click on another entity sent the manual"
	);
});

test("a select from a window or a macro leaves the previews standing", () => {
	const { game, sent, removed } = fixture();
	game.command( { kind: "item-use", slot: 13, siegePlan: { fortress: JANGAN, sites: [ SITE ] } }, 0, undefined );
	// Only 698740's world click clears the previews; a party-list select
	// never reaches it.
	const camp = {
		gid: 77,
		refObjId: CAMP,
		kind: "structure",
		name: "",
		regionId: DUNGEON,
		x: 10,
		y: 0,
		z: 10,
		heading: 0
	};
	game.command( { kind: "select", gid: camp.gid }, 0, camp );
	assert.deepEqual( removed, [], "a window select took the previews down" );
	game.command( { kind: "select", gid: siegePreviewGid( SITE.zone ), world: true }, 0, undefined );
	assert.equal(
		sent.filter( frame => frame.opcode === 0x75bd ).length,
		1,
		"the preview click no longer sent the manual"
	);
});

test("a world click during a pending target request still takes the previews down, and the select waits", () => {
	const { game, sent, removed } = fixture();
	// A monster select is answered by the server, so it stays pending.
	const monster = {
		gid: 76,
		refObjId: 1,
		kind: "monster",
		name: "",
		regionId: DUNGEON,
		x: 20,
		y: 0,
		z: 20,
		heading: 0
	};
	game.command( { kind: "select", gid: monster.gid, world: true }, 0, monster );
	game.command( { kind: "item-use", slot: 13, siegePlan: { fortress: JANGAN, sites: [ SITE ] } }, 0, undefined );
	sent.length = 0;
	// 698740 has no pending wait: 698A05 clears the previews; the port's
	// one in-flight target request keeps the select itself from the wire.
	const camp = {
		gid: 77,
		refObjId: CAMP,
		kind: "structure",
		name: "",
		regionId: DUNGEON,
		x: 10,
		y: 0,
		z: 10,
		heading: 0
	};
	assert.equal( game.command( { kind: "select", gid: camp.gid, world: true }, 0, camp ), null );
	assert.deepEqual( removed, [ siegePreviewGid( SITE.zone ) ], "the pending request kept the previews standing" );
	assert.deepEqual( sent, [], "a second select went out while one was pending" );
});
