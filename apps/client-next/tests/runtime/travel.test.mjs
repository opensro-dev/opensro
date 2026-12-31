/*
===========================================================================

travel.test.mjs - tests for travel.ts, mission-loading.ts, core.ts,
presentation.ts, ...

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { NATIVE_ONLY } from "../helpers/expanded-build.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
import {
	crossCityTeleportEnabled,
	loadCrossCityTeleportLinkRows
} from "../../../../scripts/build/shared/crossCityTeleport.mjs";
import {
	janganTombTeleportEnabled,
	loadJanganTombTeleportLinkRows
} from "../../../../scripts/build/shared/janganTombTeleport.mjs";
import { loadMuhanTeleportLinkRows, muhanEnabled } from "../../../../scripts/build/shared/muhan.mjs";
const { travelMode, resetTravelRegion, gateRequest, isReturnScroll, isStallChangeItem } = await import(
	"../../src/engine/foundation/gameplay/travel.ts"
);
const { travelLoadingQuads } = await import( "../../src/engine/foundation/ui/mission-loading.ts" );
const { createWorldCore } = await import( "../../src/engine/runtime/simulation/worker/session/world/core.ts" );
const { createPresentation } = await import( "../../src/engine/runtime/presentation/presentation.ts" );
const { decodePortalCatalog, portalMenu, portalNotice } = await import(
	"../../src/engine/foundation/gameplay/portal.ts"
);
const { noticeText } = await import( "../../src/engine/foundation/ui/notice-text.ts" );
const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { interactionApproach, interactionApproachTransition } = await import(
	"../../src/engine/foundation/gameplay/interaction-approach.ts"
);
test("the 755E40 answer switch splits group 3 by subtype: scrolls cast, subtype 4 changes the stall", () => {
	// (consumable bits) | group 3 << 7 | subtype << 11.
	const word = ( subtype ) => 3 << 2 | 3 << 5 | 3 << 7 | subtype << 11;
	assert.equal( isReturnScroll( word( 1 ) ), true );
	assert.equal( isReturnScroll( word( 3 ) ), true );
	assert.equal( isStallChangeItem( word( 4 ) ), true );
	assert.equal( isStallChangeItem( word( 1 ) ), false );
	assert.equal( isStallChangeItem( word( 3 ) ), false );
	assert.equal( isStallChangeItem( word( 4 ) | 2 ), false );
	assert.equal( isReturnScroll( word( 4 ) ), false );
});
// The links of a native build: 85 retail plus the 5 Qin-Shi tomb gates.
const RETAIL_AND_TOMB_LINKS = 90;
// The port-only switches that add teleport links, with their rows.
const LINK_SWITCHES = [
	[ muhanEnabled, loadMuhanTeleportLinkRows ],
	[ janganTombTeleportEnabled, loadJanganTombTeleportLinkRows ],
	[ crossCityTeleportEnabled, loadCrossCityTeleportLinkRows ]
];

/*
================
switchedLinks

The links the enabled port-only switches add to the published catalogue.
================
*/
function switchedLinks() {
	return LINK_SWITCHES.filter( ( [enabled] ) => enabled() )
		.reduce( ( count, [, load] ) => count + load().rows.filter( columns => Number( columns[0] ) !== 0 ).length, 0 );
}

test( "primary portal menu resolves selected reference and authored destination IDs", NATIVE_ONLY, () => {
	const raw = readPublishedAssetJsonSync( "/assets/data/teleportData.json" ),
		catalog = decodePortalCatalog( raw );
	// 85 retail links plus the 5 between the Qin-Shi tomb floors' gates
	// (GATE_JINSI_*, baked since #2043), plus the links of each port-only
	// switch the build had on (buildTeleportDataAsset.mjs).
	assert.equal( catalog.links.length, RETAIL_AND_TOMB_LINKS + switchedLinks() );
	const text = {
		"UIIT_CTL_TELEPORT_RESULT": "Teleport to [%s]area. [%d]gold",
		"UIIT_CTL_TELEPORT_FREE_RESULT": "Teleport to [%s]area.",
		"SN_ZONE_21004": "Western ferry"
	};
	const menu = portalMenu( catalog, 2011, key => text[key] ?? key );
	assert.ok(
		menu.some( row => row.id === "npc-portal:9" && row.label === "Teleport to [Western ferry]area. [500]gold" )
	);
	assert.deepEqual( portalMenu( catalog, 200001, key => key ), [], "runtime GID cannot stand in for RefObjID" );
	assert.throws(
		() => decodePortalCatalog( { ...raw, linkRows: [ ...raw.linkRows, raw.linkRows[0] ] } ),
		/duplicate/
	);
	assert.throws(
		() => decodePortalCatalog( { ...raw, linkRows: [ { sourceId: 1, destinationId: 0xffffff, fee: 0 } ] } ),
		/Unresolved/
	);
} );
test("portal refusal uses native quest/transport notices and strict reply framing", () => {
	assert.equal(
		defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x13 ) ) ).key,
		"UIIT_MSG_INTERACTION_FAIL_TOO_FAR_FROM_TRADECART"
	);
	assert.equal(
		defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x17 ) ) ).key,
		"UIIT_MSG_INTERACTION_FAIL__REQUESTED_JOB_BLOCKED_BY_QUEST"
	);
	assert.equal(
		defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x10 ) ) ).key,
		"UIIT_MSG_INTERACTION_FAIL_CANT_USE_TELEPORT_WITH_TRADECART"
	);
	assert.equal( defined( portalNotice( 0xb495, Uint8Array.of( 2, 4 ) ) ).banner, undefined );
	// The later client's gate refusals the v1.150 table leaves silent.
	for (
		const [code, text] of [
			[ 0x2d, "Too many members of your guild's side are already in the temple." ],
			[ 0x2f, "You are not allowed through this gate." ]
		]
	) {
		const refusal = defined( portalNotice( 0xb495, Uint8Array.of( 2, code ) ) );
		assert.equal( noticeText( portCopy, refusal ), text );
		assert.equal( refusal.banner, undefined );
	}
	assert.equal( portalNotice( 0xb495, Uint8Array.of( 2, 0x2e ) ), null );
	for ( const code of [ 4, 6, 7, 11, 16, 17, 18, 19, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 32, 33 ] ) {
		assert.equal( defined( portalNotice( 0xb495, Uint8Array.of( 2, code ) ) ).nativeType, 0 );
	}
	assert.equal( portalNotice( 0xb495, Uint8Array.of( 1 ) ), null );
	assert.equal( portalNotice( 0xb495, Uint8Array.of( 2, 2 ) ), null );
	for ( const p of [ [], [ 1, 0 ], [ 2 ], [ 2, 4, 0 ] ] ) {
		assert.throws( () => portalNotice( 0xb495, Uint8Array.from( p ) ) );
	}
});
test("portal catalogue carries each link's required level and defaults an unlevelled row to none", () => {
	const raw = {
		format: "sro-teleportdata",
		version: 1,
		teleportRows: [
			{ id: 1, npcRefObjId: 2011, nameSymbol: "SN_A", codeName: "GATE_A" },
			{ id: 2, npcRefObjId: 0, nameSymbol: "SN_B", codeName: "GATE_B" },
			{ id: 3, npcRefObjId: 0, nameSymbol: "SN_C", codeName: "GATE_C" }
		],
		linkRows: [
			{ sourceId: 1, destinationId: 2, fee: 0, minLevel: 20, maxLevel: 999 },
			// A catalogue published before the level was recorded
			// decodes as unrestricted rather than failing the load.
			{ sourceId: 1, destinationId: 3, fee: 5 }
		]
	};
	const catalog = decodePortalCatalog( raw );
	assert.equal( catalog.links[0]?.minLevel, 20 );
	assert.equal( catalog.links[0]?.maxLevel, 999 );
	assert.equal( catalog.links[1]?.minLevel, 0 );
	assert.equal( catalog.links[1]?.maxLevel, 0 );
	assert.throws( () =>
		decodePortalCatalog( { ...raw, linkRows: [ { sourceId: 1, destinationId: 2, fee: 0, minLevel: -1 } ] } )
	);
});
test("a noted level refusal names the required level after the native line; unnoted refusals stay native", () => {
	const copy = key =>
		key === "UIIT_MSG_INTERACTION_FAIL_OUT_OF_REQUIRED_LEVEL_FOR_TELEPORT" ?
			"Cannot transport because n does not meet the requirement." :
			key;
	const noted = defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x15 ), 20 ) );
	assert.equal(
		noticeText( copy, noted ),
		"Cannot transport because n does not meet the requirement. [Lv: 20]"
	);
	assert.equal(
		noticeText( copy, noted, "banner" ),
		"Cannot transport because n does not meet the requirement. [Lv: 20]"
	);
	const unnoted = defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x15 ) ) );
	assert.equal( unnoted.suffix, undefined );
	assert.equal( noticeText( copy, unnoted ), "Cannot transport because n does not meet the requirement." );
	// A noted level never annotates another refusal.
	assert.equal( defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x10 ), 20 ) ).suffix, undefined );
});
test("a capped band names both ends, an open band names its minimum (#3541)", () => {
	const suffix = ( minLevel, maxLevel ) =>
		defined( portalNotice( 0xb495, Uint8Array.of( 2, 0x15 ), minLevel, maxLevel ) ).suffix;
	// The 18 beginner gates refuse a player above 20: the tag says so.
	assert.equal( suffix( 1, 20 ), " [Lv: 1-20]" );
	// 999 is teleportlink's "no cap" (the Donwhang cave exit, 50-999).
	assert.equal( suffix( 50, 999 ), " [Lv: 50]" );
	assert.equal( suffix( 90, 0 ), " [Lv: 90]" );
	assert.equal( suffix( 0, 0 ), undefined );
});
test("a gate refusal answers with the noted level once, then the note is retired", () => {
	const g = createGameplay( () => {} );
	g.bootstrap( {} );
	g.seed( { gid: 1, regionId: 1, x: 0, y: 0, z: 0, heading: 0 } );
	g.take();
	g.noteGateTravel( 20 );
	assert.equal( g.receive( { opcode: 0xb495, payload: Uint8Array.of( 2, 0x15 ) }, 0 ), true );
	assert.equal( defined( defined( g.take() ).notices ).at( -1 )?.suffix, " [Lv: 20]" );
	// The answer retired the note: a later walk-in refusal keeps the
	// native line alone.
	g.receive( { opcode: 0xb495, payload: Uint8Array.of( 2, 0x15 ) }, 0 );
	assert.equal( defined( defined( g.take() ).notices ).at( -1 )?.suffix, undefined );
	// A success retires it too.
	g.noteGateTravel( 20 );
	g.receive( { opcode: 0xb495, payload: Uint8Array.of( 1 ) }, 0 );
	g.take();
	g.receive( { opcode: 0xb495, payload: Uint8Array.of( 2, 0x15 ) }, 0 );
	assert.equal( defined( defined( g.take() ).notices ).at( -1 )?.suffix, undefined );
});
test("gate travel notes the level for its refusal without changing the native request bytes", () => {
	const sent = [];
	const core = createWorldCore( frame => sent.push( frame ) );
	core.bootstrap( bootstrap );
	const latch = Buffer.alloc( 8 );
	latch.writeUInt32LE( 7 );
	core.receive( { opcode: 0x32a6, payload: latch }, 0 );
	drain( core );
	core.command( { kind: "travel-gate", gid: 7, type: 2, target: 9, minLevel: 1, maxLevel: 20 }, 0 );
	// The noted level never reaches the wire.
	assert.deepEqual(
		sent.at( -1 ),
		gateRequest( { kind: "travel-gate", gid: 7, type: 2, target: 9 } )
	);
	core.receive( { opcode: 0xb495, payload: Uint8Array.of( 2, 0x15 ) }, 0 );
	core.step( 0 );
	const batch = drain( core );
	const states = (batch?.events ?? []).filter( e => e.kind === "gameplay" ).map( e => e.state );
	const notices = states.flatMap( s => s.notices ?? [] );
	assert.equal( notices.at( -1 )?.suffix, " [Lv: 1-20]" );
	core.dispose();
});
const bootstrap = {
	protocolVersion: 3,
	nativeResult: 1,
	refObjSnapshot: [],
	localPlayerEntry: { modelRef: 1933, startProfile: { regionId: 0x694f, x: 10, y: 20, z: 30, angle: 0 } }
};
/*
================
state
================
*/
const state = ( gid, channel, value ) => {
	const p = Buffer.alloc( 6 );
	p.writeUInt32LE( gid );
	p[4] = channel;
	p[5] = value;
	return { opcode: 0x3122, payload: p };
};
/*
================
item
================
*/
const item = ( word, result = 1 ) => {
	const p = Buffer.alloc( result === 1 ? 6 : 2 );
	p[0] = result;
	if ( result === 1 ) p.writeUInt16LE( word, 4 );
	return { opcode: 0xb5bd, payload: p };
};
/*
================
drain
================
*/
function drain( owner ) {
	const batch = owner.take();
	if ( batch ) owner.ack( batch.sequence );
	return batch;
}
test("only local death selects rebirth; revival, movement and remote deaths do not", () => {
	assert.equal( travelMode( state( 7, 0, 2 ), 7 ), 1 );
	for ( const row of [ state( 8, 0, 2 ), state( 7, 0, 1 ), state( 7, 1, 2 ), state( 7, 11, 1 ) ] ) {
		assert.equal( travelMode( row, 7 ), null );
	}
	assert.throws( () => travelMode( { opcode: 0x3122, payload: Buffer.alloc( 5 ) }, 7 ) );
});
test("accepted return/reverse scroll and appearance-change replies preserve native type guards", () => {
	for ( const word of [ 0x09ec, 0x19ec ] ) assert.equal( travelMode( item( word ), 7 ), 2 );
	assert.equal( travelMode( item( 0x4eec ), 7 ), 6 );
	assert.equal( travelMode( item( 0x4eec ), 7, 1000 ), null );
	for ( const word of [ 0x09ee, 0x19cc, 0x11ec, 0x4e6c ] ) assert.equal( travelMode( item( word ), 7 ), null );
	assert.equal( travelMode( item( 0x09ec, 2 ), 7 ), null );
});
test("both reset opcodes require exactly one u16 region; unrelated packets are not resets", () => {
	for ( const opcode of [ 0x3369, 0x366a ] ) {
		assert.equal( resetTravelRegion( { opcode, payload: Uint8Array.of( 0x4f, 0x69 ) } ), 0x694f );
		for ( const length of [ 0, 1, 3 ] ) {
			assert.throws( () => resetTravelRegion( { opcode, payload: new Uint8Array( length ) } ) );
		}
	}
	assert.equal( resetTravelRegion( { opcode: 0x3122, payload: new Uint8Array() } ), null );
});
test("gate request branches encode native target widths instead of guessing a common payload", () => {
	assert.deepEqual( [ ...gateRequest( { kind: "travel-gate", gid: 7, type: 2, target: 0x12345678 } ).payload ], [
		7,
		0,
		0,
		0,
		2,
		0x78,
		0x56,
		0x34,
		0x12
	] );
	for ( const [kind, type] of [ [ "travel-gate", 5 ], [ "travel-instance", 3 ] ] ) {
		assert.deepEqual( [ ...gateRequest( { kind, gid: 7, type, target: 9 } ).payload ], [ 7, 0, 0, 0, type, 9 ] );
	}
	assert.throws( () => gateRequest( { kind: "travel-instance", gid: 7, target: 256 } ) );
	// Row 0x10's return point: 6FEF10 writes no target after type 1.
	assert.deepEqual( [ ...gateRequest( { kind: "travel-gate", gid: 7, type: 1, target: 0 } ).payload ], [
		7,
		0,
		0,
		0,
		1
	] );
	assert.throws( () => gateRequest( { kind: "travel-gate", gid: 7, type: 1, target: 1 } ) );
});
test("same-region reset publishes its mode after reset, survives rebootstrap, and never inherits remote death", () => {
	for ( const opcode of [ 0x3369, 0x366a ] ) {
		const core = createWorldCore( () => {} ), presentation = createPresentation();
		core.bootstrap( bootstrap );
		presentation.apply( drain( core ) );
		const latch = Buffer.alloc( 8 );
		latch.writeUInt32LE( 7 );
		core.receive( { opcode: 0x32a6, payload: latch }, 0 );
		core.step( 0 );
		presentation.apply( drain( core ) );
		core.receive( state( 8, 0, 2 ), 0 );
		core.receive( state( 7, 0, 2 ), 0 );
		drain( core );
		core.receive( { opcode, payload: Uint8Array.of( 0x4f, 0x69 ) }, 0 );
		const batch = drain( core );
		assert.deepEqual( batch.events.filter( e => e.kind === "travel" ), [ {
			kind: "travel",
			travel: { mode: 1, region: 0x694f, revision: 1 }
		} ] );
		// Use a fresh projection sequence because native state packets were drained above.
		const p = createPresentation();
		p.apply( { sequence: 1, events: batch.events } );
		assert.deepEqual( p.travel(), { mode: 1, region: 0x694f, revision: 1 } );
		assert.equal( p.gameplay(), null );
		core.bootstrap( bootstrap );
		assert.equal( drain( core ).events.at( -1 ).travel.mode, 1 );
		core.travelReady( 0 );
		core.clear();
		core.bootstrap( bootstrap );
		assert.equal( drain( core ).events.some( e => e.kind === "travel" ), false );
		core.dispose();
	}
});
test("loading mode dispatch includes rebirth, destinations, thief, legacy customization and mode 6 without invented artwork", () => {
	for (
		const [mode, name] of [ [ 0, "europe_2" ], [ 1, "rebirth" ], [ 2, "constantinople" ], [ 3, "constantinople" ], [
			4,
			"thief2"
		], [ 5, "charactercustom" ] ]
	) {
		assert.ok(
			travelLoadingQuads( 1024, 768, { mode, region: 0x694f }, 2, .5 )[1].texture.endsWith(
				"loading_" + name + ".texture"
			)
		);
	}
	const q = travelLoadingQuads( 1024, 768, { mode: 6, region: 0x694f }, 1, .5 );
	assert.equal( q.length, 4 );
	assert.ok( q[1].texture.endsWith( "loading_form.texture" ) );
});

test("inventory admission precedes mode changes and nonzero appearance cooldown suppresses mode 6", () => {
	for (
		const [word, cooldown, mode] of [ [ 0x09ec, 0, 2 ], [ 0x19ec, 0, 2 ], [ 0x4eec, 0, 6 ], [ 0x4eec, 1000, 0 ] ]
	) {
		const body = Buffer.alloc( 6 );
		body.writeUInt32LE( 3829 );
		body.writeUInt16LE( 1, 4 );
		const core = createWorldCore( () => {} );
		core.bootstrap( {
			...bootstrap,
			refItemSnapshot: [ {
				refObjId: 3829,
				typeFlags: word,
				nativeFields: { useCooldownDuration528: cooldown, itemParam1_29c: 30 }
			} ],
			equipItems: [ { slot: 13, refObjId: 3829, body: [ ...body ] } ]
		} );
		drain( core );
		const frame = item( word );
		frame.payload[1] = 13;
		core.receive( frame, 0 );
		core.receive( { opcode: 0x366a, payload: Uint8Array.of( 0x4f, 0x69 ) }, 0 );
		assert.equal( drain( core ).events.find( e => e.kind === "travel" ).travel.mode, mode );
		core.dispose();
	}
	const core = createWorldCore( () => {} );
	core.bootstrap( bootstrap );
	drain( core );
	// An answer for a slot the client does not hold applies nothing to the bag
	// and ends no session; 755E40 still branches on the answer's own type word,
	// so a return-scroll answer selects return travel.
	assert.doesNotThrow( () => core.receive( item( 0x09ec ), 0 ) );
	core.receive( { opcode: 0x366a, payload: Uint8Array.of( 0x4f, 0x69 ) }, 0 );
	assert.equal( drain( core ).events.find( e => e.kind === "travel" ).travel.mode, 2 );
	core.dispose();
});

test("outbound return-scroll activation selects mode before a later rejection or reset", () => {
	const body = Buffer.alloc( 6 );
	body.writeUInt32LE( 3829 );
	body.writeUInt16LE( 1, 4 );
	const sent = [], core = createWorldCore( frame => sent.push( frame ) );
	core.bootstrap( {
		...bootstrap,
		refItemSnapshot: [ { refObjId: 3829, typeFlags: 0x09ec } ],
		equipItems: [ { slot: 13, refObjId: 3829, body: [ ...body ] } ]
	} );
	drain( core );
	const latch = Buffer.alloc( 8 );
	latch.writeUInt32LE( 7 );
	core.receive( { opcode: 0x32a6, payload: latch }, 0 );
	drain( core );
	core.command( { kind: "item-use", slot: 13 }, 0 );
	assert.equal( sent[0].opcode, 0x75bd );
	core.receive( { opcode: 0xb5bd, payload: Uint8Array.of( 2, 1 ) }, 0 );
	core.receive( { opcode: 0x366a, payload: Uint8Array.of( 0x4f, 0x69 ) }, 0 );
	assert.equal( drain( core ).events.find( e => e.kind === "travel" ).travel.mode, 2 );
	core.dispose();
});

test("loading completion restores destination mode after initial entry, rebirth and appearance change", () => {
	for ( const mode of [ 0, 1, 6 ] ) {
		const body = Buffer.alloc( 6 );
		body.writeUInt32LE( 3829 );
		body.writeUInt16LE( 1, 4 );
		const core = createWorldCore( () => {} );
		core.bootstrap( {
			...bootstrap,
			refItemSnapshot: [ { refObjId: 3829, typeFlags: 0x4eec } ],
			equipItems: [ { slot: 13, refObjId: 3829, body: [ ...body ] } ]
		} );
		drain( core );
		const latch = Buffer.alloc( 8 );
		latch.writeUInt32LE( 7 );
		core.receive( { opcode: 0x32a6, payload: latch }, 0 );
		drain( core );
		if ( mode === 1 ) core.receive( state( 7, 0, 2 ), 0 );
		if ( mode === 6 ) {
			const frame = item( 0x4eec );
			frame.payload[1] = 13;
			core.receive( frame, 0 );
		}
		const reset = { opcode: 0x366a, payload: Uint8Array.of( 0x4f, 0x69 ) };
		if ( mode !== 0 ) {
			core.receive( reset, 0 );
			assert.equal( drain( core ).events.find( e => e.kind === "travel" ).travel.mode, mode );
			core.bootstrap( bootstrap );
			assert.equal( drain( core ).events.at( -1 ).travel.mode, mode );
		}
		core.travelReady( 0 );
		assert.equal( core.readyRevision(), 0 );
		core.receive( reset, 0 );
		const travel = drain( core ).events.find( e => e.kind === "travel" ).travel;
		assert.equal( travel.mode, 2 );
		assert.ok(
			travelLoadingQuads( 1024, 768, travel, 1, .5 )[1].texture.endsWith( "loading_constantinople.texture" )
		);
		core.dispose();
	}
});

const { createTargeting } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/targeting/targeting.ts"
);
const { createEntities } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
);
test("city gates decode native 24-byte structures, retain authored bounds, and retire by identity", () => {
	const e = createEntities(),
		gate = {
			refObjId: 2094,
			kind: "teleport",
			name: "Jangan",
			teleport: { radius: 10, height: 25, fortressId: 1 }
		};
	e.bootstrap( { ...bootstrap, refObjSnapshot: [ gate ] } );
	drain( e );
	const row = Buffer.alloc( 24 );
	row.writeUInt32LE( 2094 );
	row.writeUInt32LE( 252094, 4 );
	row.writeUInt16LE( 25000, 8 );
	row.writeFloatLE( 1254, 10 );
	row.writeFloatLE( -6, 14 );
	row.writeFloatLE( 1374, 18 );
	e.receive( { opcode: 0x30d7, payload: row }, 100 );
	const entity = drain( e ).events.find( e => e.kind === "spawn" ).entity;
	assert.equal( entity.kind, "teleport" );
	assert.deepEqual( entity.teleport, gate.teleport );
	assert.equal( entity.z, 1374 );
	e.receive( { opcode: 0x36ab, payload: row.subarray( 4, 8 ) }, 101 );
	assert.ok( drain( e ).events.some( e => e.kind === "despawn" && e.gid === 252094 ) );
	e.dispose();
});
test("gate selection consumes capabilities without NPC mask and reads tax only for fortress-bound references", () => {
	for ( const fortress of [ false, true ] ) {
		const t = createTargeting( () => {} );
		t.select( 252094, 0, "teleport", { fortress } );
		const p = Buffer.alloc( fortress ? 11 : 9 );
		p[0] = 1;
		p.writeUInt32LE( 252094, 1 );
		p.writeUInt32LE( 128, 5 );
		if ( fortress ) p.writeInt16LE( -10, 9 );
		assert.equal( t.receive( 0xb45a, p ), true );
		assert.equal( t.state().targetCapabilities, 128 );
		assert.equal( t.state().targetTaxRate, fortress ? -10 : 0 );
		t.clear();
		assert.equal( t.state().targetTaxRate, 0 );
	}
	const t = createTargeting( () => {} );
	t.select( 1, 0, "teleport", { fortress: true } );
	assert.throws( () => t.receive( 0xb45a, Buffer.from( [ 1, 1, 0, 0, 0, 128, 0, 0, 0 ] ) ), /teleport grant/ );
});
test("a quest exit gate's grant carries its rows after the word (0x8000000, 5D32C0)", () => {
	const grant = ( ...tail ) => {
		const p = Buffer.alloc( 9 + tail.length );
		p[0] = 1;
		p.writeUInt32LE( 285000, 1 );
		p.writeUInt32LE( 0x8000000, 5 );
		Buffer.from( tail ).copy( p, 9 );
		return p;
	};
	const t = createTargeting( () => {} );
	t.select( 285000, 0, "teleport" );
	assert.equal( t.receive( 0xb45a, grant( 1, 0 ) ), true );
	assert.equal( t.state().targetCapabilities, 0x8000000 );
	assert.deepEqual( t.state().targetGateRows, [ { kind: 0 } ] );
	t.clear();
	assert.equal( t.state().targetGateRows, undefined );
	// Kind 1 names a text symbol ([u16 length][ascii]); kind 2 a u16 point.
	t.select( 285000, 0, "teleport" );
	t.receive( 0xb45a, grant( 2, 1, 3, 0, 0x41, 0x42, 0x43, 2, 7, 0 ) );
	assert.deepEqual( t.state().targetGateRows, [ { kind: 1, symbol: "ABC" }, { kind: 2, point: 7 } ] );
	// A short or over-long row list, an unknown kind, or rows without
	// the gate flag are refused.
	t.clear();
	for ( const bad of [ grant( 2, 0 ), grant( 1, 0, 0 ), grant( 1, 9 ) ] ) {
		t.select( 285000, 0, "teleport" );
		assert.throws( () => t.receive( 0xb45a, bad ), /teleport grant/ );
		t.clear();
	}
	const flagless = grant( 1, 0 );
	flagless.writeUInt32LE( 0x80, 5 );
	t.select( 285000, 0, "teleport" );
	assert.throws( () => t.receive( 0xb45a, flagless ), /teleport grant/ );
});
test("gate approach uses native 800 range and 640 stopping distance across region boundaries", () => {
	const gate = { kind: "teleport", regionId: 25000, x: 1254, y: -6, z: 1374 };
	const pose = { regionId: 25256, x: 960, y: 20, z: 458, angle: 0 };
	const next = interactionApproach( pose, gate );
	assert.ok( next );
	assert.ok(
		Math.abs(
			Math.hypot( next.x - gate.x, next.z - gate.z + (next.regionId - gate.regionId) / 256 * 1920 ) - 640
		) < 1e-8
	);
	assert.equal( interactionApproach( next, gate ), null );
	assert.equal( interactionApproach( { ...gate, angle: 0, x: gate.x + 800 }, gate ), null );
});
test("CTF keys, flags and both pole states walk inside the server's 15-unit reach", () => {
	const pose = { regionId: 25000, x: 1100, y: 0, z: 1000, angle: 0 };
	const npc = { kind: "npc", regionId: pose.regionId, x: 1000, y: 0, z: 1000 };
	for ( const refObjId of [ 24135, 24136, 24137, 24138, 24139, 24140, 24141, 24142 ] ) {
		const objective = { ...npc, refObjId };
		const next = interactionApproach( pose, objective );
		assert.ok( next, String( refObjId ) );
		assert.ok( Math.hypot( next.x - npc.x, next.z - npc.z ) < 15 );
		assert.equal( interactionApproach( next, objective ), null );
		assert.equal( interactionApproach( { ...pose, x: 1015 }, objective ), null );
		assert.ok( interactionApproach( { ...pose, x: 1016 }, objective ) );
	}
	assert.equal( interactionApproach( pose, { ...npc, refObjId: 24143 } ), null );
	assert.equal( interactionApproach( pose, { ...npc, refObjId: 24144 } ), null );
	assert.equal( interactionApproach( pose, { ...npc, kind: "monster", refObjId: 24135 } ), null );
});
test("Styria deck boxes and flag objectives use horizontal touch range", () => {
	const pose = { regionId: 31985, x: 1137, y: -1832, z: 1902, angle: 0 };
	const box = { kind: "npc", refObjId: 90001, regionId: pose.regionId, x: 1037, y: -1810, z: pose.z };
	for ( const gid of [ 242000, 242001, 242002, 242003 ] ) {
		const target = { ...box, gid };
		const next = interactionApproach( pose, target );
		assert.ok( next );
		assert.equal( next.x, box.x + 10 );
		assert.equal( interactionApproach( { ...pose, x: box.x + 15 }, target ), null );
	}
	for ( const gid of [ 241999, 242004 ] ) {
		assert.equal( interactionApproach( pose, { ...box, gid } ), null );
	}
	assert.equal( interactionApproach( { ...pose, x: box.x }, { ...box, refObjId: 24135 } ), null );
});
test("an NPC is selected inside 240 units and approached to 240 from farther away", () => {
	const npc = { kind: "npc", regionId: 25000, x: 1000, y: 0, z: 1000 };
	assert.equal( interactionApproach( { regionId: 25000, x: 1240, y: 0, z: 1000, angle: 0 }, npc ), null );
	const next = interactionApproach( { regionId: 25000, x: 1600, y: 0, z: 1000, angle: 0 }, npc );
	assert.ok( next );
	assert.ok( Math.abs( Math.hypot( next.x - npc.x, next.z - npc.z ) - 240 ) < 1e-8 );
	// Monsters and players are selected wherever they stand.
	assert.equal(
		interactionApproach( { regionId: 25000, x: 1900, y: 0, z: 1000, angle: 0 }, { ...npc, kind: "monster" } ),
		null
	);
});
test("CTF keys, loose flags and poles are approached inside the server touch radius", () => {
	const pose = { regionId: 0x8009, x: 1100, y: 0, z: -310, angle: 0 };
	for ( const suffix of [ "MASTERKEY", "FLAG", "FLAGPOLE_RED", "FLAP_FLAGPOLE_WHITE" ] ) {
		const npc = { ...pose, kind: "npc", codename: "NPC_EVENT_FLAGWAR_" + suffix, x: 992, z: -340 };
		const next = interactionApproach( pose, npc );
		assert.ok( next );
		assert.ok( Math.hypot( next.x - npc.x, next.z - npc.z ) < 15 );
		assert.equal( interactionApproach( { ...next, y: -12 }, npc ), null );
		assert.ok( interactionApproach( { ...pose, x: npc.x + 14, z: npc.z }, npc ) );
	}
});
test("native I64 fee strings resolve the full integer format and shared tax calculation", () => {
	const catalog = decodePortalCatalog(
		readPublishedAssetJsonSync( "/assets/data/teleportData.json" )
	);
	const rows = portalMenu( catalog, 2011, key => key === "UIIT_CTL_TELEPORT_RESULT" ? "%s %I64d" : key, {
		taxRate: 10
	} );
	assert.ok( rows.some( row => row.label.endsWith( " 550" ) ) );
	assert.ok( rows.every( row => !row.label.includes( "%" ) ) );
});

test("the Jangan gate folds the Qin-Shi tomb floors under one row, floor 4 by corner (port-only)", () => {
	const row = ( id, codeName, npcRefObjId, nameSymbol ) => ({ id, codeName, npcRefObjId, nameSymbol, regionId: 0 });
	const link = ( sourceId, destinationId, fee ) => ({ sourceId, destinationId, fee });
	const catalog = decodePortalCatalog( {
		format: "sro-teleportdata",
		version: 1,
		teleportRows: [
			row( 1, "GATE_CH", 2094, "SN_ZONE_22001" ),
			row( 2, "GATE_WC", 2095, "SN_ZONE_22002" ),
			row( 50, "GATE_JINSI_IN", 0, "SN_ZONE_26001" ),
			row( 53, "GATE_JINSI_02x01_09", 0, "SN_ZONE_26002" ),
			row( 125, "GATE_JINSI_04x01-bldg", 23280, "SN_ZONE_26004" ),
			row( 129, "GATE_JINSI_04x05", 0, "SN_ZONE_26004" ),
			row( 130, "GATE_JINSI_05x01", 0, "SN_ZONE_26005" )
		],
		linkRows: [
			link( 1, 2, 5000 ),
			link( 1, 50, 40000 ),
			link( 1, 53, 40000 ),
			link( 1, 129, 40000 ),
			link( 125, 130, 0 )
		]
	} );
	const copy = key =>
		key === "UIIT_CTL_TELEPORT_RESULT" ? "%s %d" : key === "UIIT_CTL_TELEPORT_FREE_RESULT" ? "%s" : key;
	assert.deepEqual( portalMenu( catalog, 2094, copy ), [
		{ id: "npc-portal:2", label: "SN_ZONE_22002 5000" },
		{ id: "npc-portal-group:qinshi-tomb", label: "SN_ZONE_23001" }
	] );
	assert.deepEqual( portalMenu( catalog, 2094, copy, { group: "qinshi-tomb", taxRate: 10 } ), [
		{ id: "npc-portal:50", label: "SN_ZONE_26001 44000" },
		{ id: "npc-portal:53", label: "SN_ZONE_26002 44000" },
		{ id: "npc-portal:129", label: "SN_ZONE_26004(Northwest) 44000" }
	] );
	// The tomb's own gates keep the native flat menu.
	assert.deepEqual( portalMenu( catalog, 23280, copy ), [
		{ id: "npc-portal:130", label: "SN_ZONE_26005" }
	] );
});

test("the Jangan gate folds the Sky Temple fields under one Shambhala row (port-only)", () => {
	const row = ( id, codeName, npcRefObjId, nameSymbol ) => ({ id, codeName, npcRefObjId, nameSymbol, regionId: 0 });
	const link = ( sourceId, destinationId, fee ) => ({ sourceId, destinationId, fee });
	const catalog = decodePortalCatalog( {
		format: "sro-teleportdata",
		version: 1,
		teleportRows: [
			row( 1, "GATE_CH", 2094, "SN_ZONE_22001" ),
			row( 2, "GATE_WC", 2095, "SN_ZONE_22002" ),
			row( 349, "GATE_OTHER_SKYTEMPLE_A", 43803, "RN_OTHER_SKYTEMPLE_A_01" ),
			row( 352, "GATE_OTHER_SKYTEMPLE_D", 43806, "RN_OTHER_SKYTEMPLE_D_01" )
		],
		linkRows: [
			link( 1, 2, 5000 ),
			link( 1, 349, 0 ),
			link( 1, 352, 0 ),
			link( 349, 1, 0 )
		]
	} );
	const copy = key =>
		key === "UIIT_CTL_TELEPORT_RESULT" ? "%s %d" : key === "UIIT_CTL_TELEPORT_FREE_RESULT" ? "%s" : key;
	assert.deepEqual( portalMenu( catalog, 2094, copy ), [
		{ id: "npc-portal:2", label: "SN_ZONE_22002 5000" },
		{ id: "npc-portal-group:sky-temple", label: "Shambhala" }
	] );
	assert.deepEqual( portalMenu( catalog, 2094, copy, { group: "sky-temple" } ), [
		{ id: "npc-portal:349", label: "RN_OTHER_SKYTEMPLE_A_01" },
		{ id: "npc-portal:352", label: "RN_OTHER_SKYTEMPLE_D_01" }
	] );
	// A field's own gate keeps the flat menu back to Jangan.
	assert.deepEqual( portalMenu( catalog, 43803, copy ), [
		{ id: "npc-portal:1", label: "SN_ZONE_22001" }
	] );
});

test("an interaction approach retires on cancellation, arrival or matching despawn, never another entity", () => {
	const idle = { phase: "idle" }, target = { gid: 252094 };
	const moving = interactionApproachTransition( idle, { kind: "begin", target } );
	assert.equal( interactionApproachTransition( moving, { kind: "despawn", gid: 9 } ), moving );
	for ( const event of [ { kind: "cancel" }, { kind: "arrived" }, { kind: "despawn", gid: 252094 } ] ) {
		assert.deepEqual( interactionApproachTransition( moving, event ), idle );
	}
});
