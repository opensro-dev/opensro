/*
===========================================================================

minimap.test.mjs - tests for minimap-markers.ts, minimap-tiles.ts,
minimap-catalog.ts, minimap-floor.ts, ...

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import {
	readPublishedAssetBytes,
	readPublishedAssetJson,
	readPublishedAssetJsonSync
} from "../../../../scripts/lib/publishedAsset.mjs";
import { readFile } from "node:fs/promises";
const {
	minimapEntityIcon,
	minimapMarkers,
	minimapEdge,
	minimapHunting,
	minimapOffset,
	minimapWaypoint,
	questMarkerTargets
} = await import(
	"../../src/engine/foundation/ui/minimap-markers.ts"
);
const { minimapTiles, minimapDungeons, minimapDungeonRooms, minimapArt } = await import(
	"../../src/engine/foundation/ui/minimap-tiles.ts"
);
const { minimapNpcPositions } = await import( "../../src/engine/foundation/ui/minimap-catalog.ts" );
const { minimapSameFloor, minimapPoseKey, minimapFloorQueries } = await import(
	"../../src/engine/foundation/ui/minimap-floor.ts"
);
const { academyPacket } = await import( "../../src/engine/foundation/gameplay/academy.ts" );
const { huntingPose } = await import( "../../src/engine/foundation/gameplay/hunting.ts" );
const { createCombat } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/combat/combat.ts"
);
const { createMovement } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/movement/movement.ts"
);
const pose = { regionId: 257, x: 800, y: 10, z: 800, angle: 0 }, game = { localGid: 1, pose };
const u32 = n => [ n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 ], u16 = n => [ n & 255, n >>> 8 & 255 ];
const entity = ( gid, extra = {} ) => ({ ...pose, gid, heading: 0, kind: "monster", rarity: 0, ...extra });
test("NPC catalog preserves signed dungeon sectors, float32 coordinates and first duplicate", () => {
	const rows = minimapNpcPositions( {
		format: "sro-npcpos",
		version: 1,
		rows: [ "7\t-32767\t605.84003\t-9.9799995\t202.72", "7\t257\t0\t0\t0" ]
	} );
	assert.deepEqual( rows.get( 7 ), {
		regionId: 32769,
		x: Math.fround( 605.84003 ),
		y: Math.fround( -9.9799995 ),
		z: Math.fround( 202.72 ),
		angle: 0
	} );
});
test("all rarity bytes use equality 3 or 8 (v1.188 663790); transparent state removes every ordinary actor class", () => {
	for ( let rarity = 0; rarity < 256; rarity++ ) {
		assert.ok(
			defined( minimapEntityIcon( entity( 2, { rarity } ) ) ).endsWith(
				rarity === 3 || rarity === 8 ? "_unique.texture" : "_monster.texture"
			)
		);
	}
	for ( const [kind, icon] of [ [ "cos", "animal" ], [ "npc", "npc" ], [ "player", "otherplayer" ] ] ) {
		assert.ok( defined( minimapEntityIcon( entity( 2, { kind } ) ) ).endsWith( "_" + icon + ".texture" ) );
		assert.equal( minimapEntityIcon( entity( 2, { kind, appearanceState: [ 1, 0, 4 ] } ) ), null );
	}
	assert.equal( minimapEntityIcon( entity( 2, { kind: "ground-item" } ) ), null );
});
test("a Treasure Rush chest's reference hides it from the minimap (port-only, custom)", () => {
	assert.equal( minimapEntityIcon( entity( 2, { minimapHidden: true } ) ), null );
	assert.ok( defined( minimapEntityIcon( entity( 2, { minimapHidden: false } ) ) ).endsWith( "_monster.texture" ) );
});
test("3122 status writer crosses the entity journal and changes minimap eligibility without despawn", async () => {
	const { createEntities } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/entities/entities.ts"
	);
	const fixture = JSON.parse(
			await readFile( "../server/internal/game/enterworld/testdata/monster_spawn_fixture.json", "utf8" )
		),
		owner = createEntities();
	const flush = () => {
		const b = owner.take();
		if ( b ) owner.ack( b.sequence );
		return b;
	};
	owner.bootstrap( {
		protocolVersion: 3,
		nativeResult: 1,
		refObjSnapshot: fixture.refObjSnapshot,
		localPlayerEntry: { modelRef: 1933, startProfile: { regionId: 25256, x: 1, y: 2, z: 3, angle: 0 } }
	} );
	flush();
	for ( const p of fixture.packets ) {
		owner.receive( { opcode: p.opcode, payload: Buffer.from( p.payloadHex, "hex" ) } );
	}
	const original = defined( defined( flush() ).events.find( e => e.kind === "spawn" ) ).entity;
	assert.ok( minimapEntityIcon( original ) );
	for ( const status of [ 4, 0 ] ) {
		owner.receive( { opcode: 0x3122, payload: Uint8Array.from( [ ...u32( original.gid ), 4, status ] ) } );
		const entity = defined( defined( flush() ).events.find( e => e.kind === "state" ) ).entity;
		assert.equal( minimapEntityIcon( entity ) === null, status === 4 );
		assert.equal( owner.count(), 1 );
	}
	assert.notEqual( defined( original.appearanceState )[2], 4 );
	owner.dispose();
});
test("registry has no 512 prefix; strict circular cutoff excludes corners and equality", () => {
	const rows = Array.from( { length: 600 }, ( _, i ) => entity( i + 2 ) );
	rows[599] = { ...rows[599], rarity: 3 };
	assert.equal( minimapMarkers( pose, game, rows, 1920, 55 ).length, 600 );
	assert.ok( defined( minimapMarkers( pose, game, rows, 1920, 55 ).at( -1 ) ).path.endsWith( "_unique.texture" ) );
	assert.equal(
		minimapMarkers( pose, game, [ entity( 2, { x: 847 } ), entity( 3, { x: 840, z: 840 } ) ], 1920, 55 ).length,
		0
	);
});
test("party and academy retain separate self, offline, world, order and edge rules", () => {
	const social = {
		self: 1,
		localName: "Me",
		members: [ { id: 1, name: "Me", war: 65537, region: 257, x: 800, y: 10, z: 800 }, {
			id: 2,
			name: "Friend",
			war: 65537,
			region: 257,
			x: 850,
			y: 10,
			z: 800
		} ]
	};
	const academy = {
		member: true,
		members: [ { id: 9, name: "Offline", offline: true, war: 65537, ...pose }, {
			id: 3,
			name: "Student",
			offline: false,
			war: 65537,
			...pose,
			x: 850
		} ]
	};
	const markers = minimapMarkers( pose, { ...game, social, academy }, [], 1920, 55 );
	assert.deepEqual( markers.map( m => [ m.size, m.x, m.path.split( "_" ).at( -1 ) ] ), [ [
		32,
		47,
		"apprenticeshiparrow.texture"
	], [ 16, 47, "partyarrow.texture" ] ] );
	const live = entity( 8, { kind: "player", name: "Friend", x: 810 } );
	assert.equal( defined( minimapMarkers( pose, { ...game, social }, [ live ], 1920, 55 ).at( -1 ) ).x, 10 );
	assert.equal( minimapMarkers( pose, { ...game, social, fortress: { worldId: 2 } }, [], 1920, 55 ).length, 0 );
	for ( const kind of [ "party", "apprenticeship", "quest" ] ) {
		assert.equal( minimapEdge( [ 0, 0 ], kind ).rotation, 0 );
		assert.ok( minimapEdge( [ 47, 0 ], kind ).path.endsWith( "arrow.texture" ) );
		assert.equal( minimapEdge( [ 46, 0 ], kind ).size, kind === "quest" ? 16 : 8 );
	}
});
test("edge arrows turn with the target's direction, not mirrored north-south (#6453)", () => {
	// Screen space: x right, y down (minimapOffset returns -dz). The player's own
	// arrow rotates by its screen direction (minimapRotation), so an edge arrow
	// must too: its rotation relative to a target due east is the target's angle.
	const turn = a => ((a % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
	const east = minimapEdge( [ 60, 0 ], "party" ).rotation;
	for ( const [x, y] of [ [ 0, -60 ], [ 0, 60 ], [ 50, -50 ], [ -50, 50 ] ] ) {
		const arrow = minimapEdge( [ x, y ], "party" );
		assert.ok(
			Math.abs( turn( arrow.rotation - east - Math.atan2( y, x ) ) ) < 1e-9,
			`offset ${x},${y}: rotation ${arrow.rotation}`
		);
	}
});
test("guide waypoint rings its point on the radar and arrow-clamps off it (#3394)", () => {
	const inside = defined( minimapWaypoint( pose, { ...pose, x: 810, z: 790 }, 1920 ) );
	assert.deepEqual( [ inside.x, inside.y, inside.size, inside.rotation ], [ 10, 10, 16, 0 ] );
	assert.ok( inside.path.endsWith( "wmap_sign_huntingpoint.texture" ) );
	const outside = defined( minimapWaypoint( pose, { ...pose, x: 900 }, 1920 ) );
	assert.deepEqual( [ outside.x, outside.size, outside.rotation ], [ 47, 32, -Math.PI ] );
	assert.ok( outside.y === 0 );
	assert.ok( outside.path.endsWith( "mm_sign_questarrow.texture" ) );
});
test("academy location and online lifecycle packets preserve detached snapshots and signed coordinates", () => {
	let state = { member: true, localMemberId: 1, members: [ { id: 2, name: "Peer", offline: true } ], rows: [] };
	const old = state;
	state = academyPacket( state, {
		opcode: 0x3ac5,
		payload: Uint8Array.from( [
			13,
			...u32( 2 ),
			1,
			0,
			65,
			...u32( 65537 ),
			...u16( 32769 ),
			...u16( -25 ),
			...u16( 300 ),
			...u16( -80 )
		] )
	} );
	assert.deepEqual( [ state.members[0].x, state.members[0].y, state.members[0].z ], [ -25, 300, -80 ] );
	assert.equal( old.members[0].x, undefined );
	state = academyPacket( state, { opcode: 0x3ac5, payload: Uint8Array.from( [ 5, ...u32( 2 ), 1, 0 ] ) } );
	assert.equal( state.members[0].offline, false );
	state = academyPacket( state, { opcode: 0x3ac5, payload: Uint8Array.from( [ 4, ...u32( 2 ), 0 ] ) } );
	assert.equal( state.members.length, 0 );
});
test("B5ED creates hunting records; duplicate owner, unspawned movement and ordered teardown retain native ownership", () => {
	let source = entity( 8 );
	const c = createCombat( gid => gid === 8 ? source : undefined );
	c.references( [ { id: 4, status: false, effectRider: false, huntingPoint: true, stealthDuration: true } ] );
	c.seed( 1, {} );
	c.cooldownReferences( 1, [] );
	const start = ( token, owner ) =>
		Uint8Array.from( [ ...u32( 4 ), ...u32( token ), ...u32( owner ), 1, 0, 65, ...u32( 10000 ) ] );
	c.receive( 0xb5ed, start( 50, 8 ), 0 );
	const previous = c.state().huntingPoints;
	c.receive( 0xb5ed, start( 51, 8 ), 1 );
	assert.equal( c.state().huntingPoints[0].token, 50 );
	source = undefined;
	const p = new Uint8Array( 20 ), v = new DataView( p.buffer );
	v.setUint16( 0, 257, true );
	v.setFloat32( 2, 900, true );
	v.setFloat32( 6, 10, true );
	v.setFloat32( 10, 800, true );
	v.setUint16( 14, 16384, true );
	v.setUint32( 16, 8, true );
	c.receive( 0x30e3, p, 2 );
	assert.equal( previous[0].x, 800 );
	assert.equal( c.state().huntingPoints[0].x, 900 );
	assert.equal( minimapHunting( pose, c.state(), [], 1920 )[0].x, 47 );
	c.receive( 0xb5ed, start( 50, 9 ), 3 );
	assert.equal( c.state().huntingPoints[1].regionId, 0 );
	c.receive( 0xb6a0, Uint8Array.from( [ 1, ...u32( 50 ) ] ), 4 );
	assert.deepEqual( c.state().huntingPoints.map( p => p.gid ), [ 9 ] );
	c.clear();
	assert.deepEqual( c.state().huntingPoints, [] );
});
test("a hunted peer in view turns its marker by its live heading, not the last 0x30E3 sample", () => {
	// Native movement (#3721) sends one B738 per move and no per-tick 0x30E3,
	// so a peer in view walks and turns without the marker's sample changing.
	const point = { ...pose, z: 900, gid: 8, token: 4, name: "Hunt", angle: 0 };
	const live = entity( 8, { x: 900, z: 900, heading: 16384 } );
	assert.deepEqual( huntingPose( point, [ live ] ), { regionId: 257, x: 900, y: 10, z: 900, angle: 16384 } );
	assert.equal( huntingPose( point, [] ), point );
	const [marker] = minimapHunting( pose, { huntingPoints: [ point ] }, [ live ], 1920 );
	assert.equal( marker.rotation, -Math.PI / 2 );
	assert.ok( marker.x > 0 );
	assert.equal( minimapHunting( pose, { huntingPoints: [ point ] }, [], 1920 )[0].rotation, -0 );
});
test("B5ED linked source retains its subject and authored duration without creating a hunting point", () => {
	const c = createCombat();
	c.references( [ {
		id: 7246,
		status: false,
		effectRider: false,
		huntingPoint: false,
		stealthDuration: false,
		effectDurationMs: 1800000
	} ] );
	c.cooldownReferences( 1, [] );
	const p = Uint8Array.from( [ ...u32( 7246 ), ...u32( 50 ), ...u32( 8 ), 4, 0, 80, 101, 101, 114 ] );
	c.receive( 0xb5ed, p, 500 );
	const previous = c.state().attachedEffects;
	assert.deepEqual( previous[0].subject, { gid: 8, name: "Peer" } );
	assert.equal( previous[0].gid, 1 );
	assert.equal( previous[0].remainingMs, 1800000 );
	assert.equal( previous[0].receivedAtMs, 500 );
	assert.deepEqual( c.state().huntingPoints, [] );
	c.receive( 0xb6a0, Uint8Array.from( [ 1, ...u32( 50 ) ] ), 600 );
	assert.equal( c.state().attachedEffects.length, 0 );
	assert.equal( previous.length, 1 );
	assert.throws( () => c.receive( 0xb5ed, Uint8Array.from( [ ...p, ...u32( 100 ) ] ), 700 ), /length/ );
});
test("dungeon navigation owns floor identity, invalidates admission and clears queries", () => {
	const mesh = y => ({
		vertices: Float32Array.from( [ 0, y, 0, 100, y, 0, 100, y, 100, 0, y, 100 ] ),
		cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
		edges: Uint32Array.from( [ 1, 2, 0, 65535, 3, 0, 0, 2, 0, 1, 4, 1 ] ),
		bounds: [ 0, y, 0, 100, y, 100 ],
		passThrough: false
	});
	const m = createMovement( () => {} ),
		p = { regionId: 32769, x: 10, y: 10, z: 50, angle: 0 },
		other = { ...p, y: 100 };
	m.seed( p );
	m.minimapFloors( [ p, other ] );
	assert.equal( m.state().navigationFloor, undefined );
	m.navigation( 32769, {
		regionId: 32769,
		complete: true,
		objects: [ { x: 0, y: 0, z: 0, yaw: 0, mesh: mesh( 10 ), block: 0, floor: 0 }, {
			x: 0,
			y: 0,
			z: 0,
			yaw: 0,
			mesh: mesh( 100 ),
			block: 1,
			floor: 1
		} ]
	} );
	const s = m.state();
	assert.equal( s.navigationFloor, 0 );
	assert.equal( s.minimapFloors[minimapPoseKey( other )], 1 );
	assert.equal( minimapSameFloor( p, other, s ), false );
	assert.equal( minimapSameFloor( p, p, s ), true );
	const f1Mob = entity( 10, { regionId: 32769, x: 12, y: 10, z: 50 } ),
		f2Mob = entity( 11, { regionId: 32769, x: 14, y: 100, z: 50 } ),
		outdoorMob = entity( 12, { regionId: 257, x: 12, y: 10, z: 50 } );
	const queries = minimapFloorQueries( { pose: p }, [], [ f1Mob, f2Mob, outdoorMob ] );
	assert.deepEqual(
		queries.map( minimapPoseKey ),
		[ minimapPoseKey( f1Mob ), minimapPoseKey( f2Mob ) ]
	);
	m.minimapFloors( queries );
	const s2 = m.state();
	const dungeonMarkers = minimapMarkers(
		p,
		{ ...s2, localGid: 1, pose: p },
		[ f1Mob, f2Mob ],
		1920,
		55
	);
	assert.equal( dungeonMarkers.length, 1 );
	assert.equal( dungeonMarkers[0].x, 2 );
	m.clear();
	assert.equal( m.state().navigationFloor, undefined );
	assert.deepEqual( m.state().minimapFloors, {} );
});
test("an ownerless stand re-resolves floor and block within one navigation cell", () => {
	// Two dungeon decks over one footprint at different heights. Without
	// an owner the floor and block belong to the exact point (height
	// included), so a second stand in the same 20-unit cell must not
	// inherit the first stand's values (#3184 review).
	const mesh = y => ({
		vertices: Float32Array.from( [ 0, y, 0, 100, y, 0, 100, y, 100, 0, y, 100 ] ),
		cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
		edges: Uint32Array.from( [ 1, 2, 0, 65535, 3, 0, 0, 2, 0, 1, 4, 1 ] ),
		bounds: [ 0, y, 0, 100, y, 100 ],
		passThrough: false
	});
	const m = createMovement( () => {} );
	m.seed( { regionId: 32769, x: 10, y: 10, z: 50, angle: 0 } );
	m.navigation( 32769, {
		regionId: 32769,
		complete: true,
		objects: [ { x: 0, y: 0, z: 0, yaw: 0, mesh: mesh( 10 ), block: 0, floor: 0 }, {
			x: 0,
			y: 0,
			z: 0,
			yaw: 0,
			mesh: mesh( 100 ),
			block: 1,
			floor: 1
		} ]
	} );
	const low = m.state();
	assert.equal( low.navigationFloor, 0 );
	assert.equal( low.navigationBlock, 0 );
	m.seed( { regionId: 32769, x: 15, y: 100, z: 55, angle: 0 } );
	const high = m.state();
	assert.equal( high.navigationFloor, 1 );
	assert.equal( high.navigationBlock, 1 );
});
test("a walking dungeon entity keeps its floor answer across the query round trip", () => {
	const mesh = y => ({
		vertices: Float32Array.from( [ 0, y, 0, 100, y, 0, 100, y, 100, 0, y, 100 ] ),
		cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
		edges: Uint32Array.from( [ 1, 2, 0, 65535, 3, 0, 0, 2, 0, 1, 4, 1 ] ),
		bounds: [ 0, y, 0, 100, y, 100 ],
		passThrough: false
	});
	const m = createMovement( () => {} ),
		p = { regionId: 32769, x: 10, y: 10, z: 50, angle: 0 };
	m.seed( p );
	m.navigation( 32769, {
		regionId: 32769,
		complete: true,
		objects: [ { x: 0, y: 0, z: 0, yaw: 0, mesh: mesh( 10 ), block: 0, floor: 0 }, {
			x: 0,
			y: 0,
			z: 0,
			yaw: 0,
			mesh: mesh( 100 ),
			block: 1,
			floor: 1
		} ]
	} );
	// The UI queries the mob where it stands; by the time the published
	// answer is looked up, the mob has walked on inside the same room.
	const mob = entity( 20, { regionId: 32769, x: 12, y: 10, z: 50 } );
	m.minimapFloors( minimapFloorQueries( { pose: p }, [], [ mob ] ) );
	const state = m.state(), walked = { ...mob, x: mob.x + 3, z: mob.z + 2 };
	assert.equal( minimapSameFloor( p, walked, state ), true );
	assert.equal(
		minimapMarkers( p, { ...state, localGid: 1, pose: p }, [ walked ], 1920, 55 ).length,
		1
	);
	// A mob on the next floor up still gates out, walked or not.
	const upper = entity( 21, { regionId: 32769, x: 12, y: 100, z: 50 } );
	m.minimapFloors( minimapFloorQueries( { pose: p }, [], [ upper ] ) );
	assert.equal( minimapSameFloor( p, { ...upper, x: upper.x + 3 }, m.state() ), false );
});
test("a dungeon marker keeps its floor while its cell awaits the worker's answer (#6328)", () => {
	// A mob that walks into the next 16-unit cell, or whose ground height
	// sits on an 8-unit cell line, is looked up under a key the worker has
	// not answered yet. Its marker blinked out for that frame (video in
	// #6328); the cell it came from still holds the answer.
	const mesh = y => ({
		vertices: Float32Array.from( [ 0, y, 0, 100, y, 0, 100, y, 100, 0, y, 100 ] ),
		cells: Uint16Array.from( [ 0, 1, 2, 0, 2, 3 ] ),
		edges: Uint32Array.from( [ 1, 2, 0, 65535, 3, 0, 0, 2, 0, 1, 4, 1 ] ),
		bounds: [ 0, y, 0, 100, y, 100 ],
		passThrough: false
	});
	const m = createMovement( () => {} ),
		p = { regionId: 32769, x: 10, y: 10, z: 50, angle: 0 };
	m.seed( p );
	m.navigation( 32769, {
		regionId: 32769,
		complete: true,
		objects: [ { x: 0, y: 0, z: 0, yaw: 0, mesh: mesh( 10 ), block: 0, floor: 0 }, {
			x: 0,
			y: 0,
			z: 0,
			yaw: 0,
			mesh: mesh( 100 ),
			block: 1,
			floor: 1
		} ]
	} );
	const mob = entity( 20, { regionId: 32769, x: 30, y: 8.1, z: 50 } ),
		upper = entity( 21, { regionId: 32769, x: 30, y: 100, z: 50 } );
	m.minimapFloors( minimapFloorQueries( { pose: p }, [], [ mob, upper ] ) );
	const state = m.state();
	for ( const moved of [ { ...mob, x: 32.5 }, { ...mob, y: 7.9 }, { ...mob, x: 32.5, y: 7.9, z: 47.5 } ] ) {
		assert.equal( minimapSameFloor( p, moved, state ), true, JSON.stringify( moved ) );
	}
	assert.equal(
		minimapMarkers( p, { ...state, localGid: 1, pose: p }, [ { ...mob, x: 32.5 } ], 1920, 55 ).length,
		1
	);
	// The floor above still gates out across its own cell line.
	assert.equal( minimapSameFloor( p, { ...upper, x: 32.5 }, state ), false );
	// A pose with no answered cell anywhere near it stays unknown.
	assert.equal( minimapSameFloor( p, { ...mob, x: 80 }, state ), false );
});
test("a party member on the same Ch'in Tomb floor passes the floor gate (issue #3775)", async () => {
	// The Tomb spreads its floors over regions 0x8002..0x8007, one DOF
	// each; B3 is jinsi_floor03 (32773). Its blocks all author floor 0,
	// so a member broadcast on the player's own floor resolves to it.
	const { dungeonNavigation } = await import( "../../src/engine/foundation/navigation/dungeon-navigation.ts" );
	const { rosterPositions } = await import( "../../src/engine/foundation/ui/minimap-markers.ts" );
	// The reader serves the packed .json.gz member decoded.
	const manifest = readPublishedAssetJsonSync( "/assets/world/dungeon/dungeon-resources.json" );
	const regionId = 32773, product = dungeonNavigation( manifest, regionId );
	// A standable point: the yaw-applied centroid of the first object's
	// mesh that owns one (decorative pieces own no cell within 2 units).
	const stand = ( object ) => {
		const vs = object.mesh.vertices, c = Math.cos( object.yaw ), s = Math.sin( object.yaw );
		let x = 0, y = 0, z = 0;
		for ( let i = 0; i < vs.length; i += 3 ) {
			x += object.x + c * vs[i] - s * vs[i + 2];
			y += object.y + vs[i + 1];
			z += object.z + s * vs[i] + c * vs[i + 2];
		}
		const n = vs.length / 3;
		return { regionId, x: x / n, y: y / n, z: z / n, angle: 0 };
	};
	const m = createMovement( () => {} );
	let p, stood;
	for ( const object of product.objects ) {
		const candidate = stand( object );
		m.seed( candidate );
		m.navigation( regionId, product );
		if ( m.state().navigationFloor === 0 ) {
			p = candidate;
			stood = object;
			break;
		}
	}
	assert.ok( p && stood, "a standable point on B3 resolves floor 0" );
	// The mate stands on a vertex of the same floor mesh.
	const vs = stood.mesh.vertices, c = Math.cos( stood.yaw ), s = Math.sin( stood.yaw );
	const mate = {
		x: stood.x + c * vs[0] - s * vs[2],
		y: stood.y + vs[1],
		z: stood.z + s * vs[0] + c * vs[2]
	};
	const social = {
		localName: "me",
		self: 1,
		members: [
			{
				id: 1,
				name: "me",
				region: regionId,
				x: Math.trunc( p.x ),
				y: Math.trunc( p.y ),
				z: Math.trunc( p.z ),
				war: 0x10001
			},
			{
				id: 2,
				name: "mate",
				region: regionId,
				x: Math.trunc( mate.x ),
				y: Math.trunc( mate.y ),
				z: Math.trunc( mate.z ),
				war: 0x10001
			}
		]
	};
	const game = { pose: p, fortress: { worldId: 0x10001 }, social };
	m.minimapFloors( minimapFloorQueries( game, [], [] ) );
	const state = m.state();
	assert.equal( state.navigationFloor, 0 );
	assert.deepEqual(
		rosterPositions( p, { ...state, fortress: { worldId: 0x10001 }, social }, [] ).map( row => row.name ),
		[ "mate" ]
	);
});
test("dungeon tiles use floor-specific art and negative logical coordinate sectors; absent art stays absent", () => {
	const floor = {
		floorIndex: 1,
		floorLabel: "F2",
		directory: "donwhang",
		prefix: "dh_a01_floor02",
		tiles: [ "127x127", "128x127" ]
	};
	const map = minimapDungeons( {
		format: "sro-mission-dungeon-minimap-manifest",
		version: 1,
		dungeons: [ { sectorId: 32769, floors: [ floor ] } ]
	} );
	assert.equal( defined( map.get( 32769 ) )[0], floor );
	// The same catalog carries the DOF room-name symbols, by room index.
	const rooms = minimapDungeonRooms( {
		format: "sro-mission-dungeon-minimap-manifest",
		version: 1,
		dungeons: [
			{ sectorId: 32769, rooms: [ "DH_A01_F01_ROOM_01", "DH_A01_F01_ROOM_02" ] },
			{ sectorId: 32770 }
		]
	} );
	assert.deepEqual( rooms.get( 32769 ), [ "DH_A01_F01_ROOM_01", "DH_A01_F01_ROOM_02" ] );
	assert.deepEqual( rooms.get( 32770 ), [] );
	assert.throws(
		() =>
			minimapDungeonRooms( {
				format: "sro-mission-dungeon-minimap-manifest",
				version: 1,
				dungeons: [ { sectorId: 32769, rooms: [ 1 ] } ]
			} ),
		/region/
	);
	const p = { ...pose, regionId: 32769, x: -10, z: -10 };
	assert.equal( minimapTiles( p, 160 ).length, 0 );
	const art = new Map(
		floor.tiles.map( t => {
			const base = "/assets/images/media_extracted/minimap_d/donwhang/dh_a01_floor02_" + t;
			return [ base, base + ".texture" ];
		} )
	);
	const tiles = minimapTiles( p, 160, floor, art );
	assert.equal( tiles.length, 2 );
	assert.ok( tiles.every( t => t.path.includes( "/donwhang/dh_a01_floor02_" ) && t.path.endsWith( ".texture" ) ) );
	assert.equal( minimapTiles( pose, 160 ).length, 0 );
});
test("hunting has no roster floor gate; the region adapter uses zero offset for either dungeon", () => {
	const target = { ...pose, regionId: 32769, x: 900 };
	assert.deepEqual( minimapOffset( pose, target, 1920 ), [ 100, -0 ] );
	assert.equal( minimapSameFloor( pose, target, game ), false );
	assert.equal( minimapHunting( pose, { huntingPoints: [ { ...target, gid: 8, token: 4 } ] }, [], 1920 )[0].x, 47 );
});

test("unique marker keeps its 12px artwork readable alongside 8px ordinary dots", () => {
	const p = { regionId: 25256, x: 960, y: 0, z: 960, angle: 0 };
	const markers = minimapMarkers(
		p,
		null,
		[ { ...p, gid: 1, kind: "monster", rarity: 3, heading: 0 }, {
			...p,
			gid: 2,
			kind: "monster",
			rarity: 0,
			heading: 0
		} ],
		128,
		64
	);
	assert.deepEqual( markers.map( m => m.size ), [ 12, 8 ] );
});

test("all outdoor region grids request only retail artwork, including every edge and hole", async () => {
	const catalog = await readPublishedAssetJson( "/assets/data/mission-dungeon-minimap.json" ),
		art = minimapArt( catalog ),
		seen = new Set();
	const published = new Set( [ ...art.values() ].map( p => p.toLowerCase() ) );
	for ( let regionId = 0; regionId < 32768; regionId++ ) {
		for ( const tile of minimapTiles( { ...pose, regionId }, 160, undefined, art ) ) {
			assert.ok( published.has( tile.path.toLowerCase() ) );
			seen.add( tile.path.toLowerCase() );
		}
	}
	const outdoor = [ ...published ].filter( p => p.includes( "/minimap/" ) );
	assert.equal( seen.size, outdoor.length );
	for ( const p of outdoor ) assert.ok( seen.has( p ) );
	const edge = minimapTiles( { ...pose, regionId: (110 << 8) | 77 }, 160, undefined, art );
	assert.ok( edge.some( t => /\/77x110\.(?:png|texture)$/.test( t.path ) ) );
	assert.ok( !edge.some( t => /\/77x111\./.test( t.path ) ) );
	assert.throws( () => minimapArt( { ...catalog, tilePaths: undefined } ), /catalog/ );
	assert.throws(
		() => minimapArt( { ...catalog, tilePaths: [ catalog.tilePaths[0], catalog.tilePaths[0] ] } ),
		/path/
	);
	assert.throws(
		() => minimapArt( { ...catalog, tilePaths: [ "/assets/images/Media_extracted/minimap/../bad.texture" ] } ),
		/path/
	);
	// One tile cannot ship as both a texture and a PNG.
	assert.throws(
		() =>
			minimapArt( {
				...catalog,
				tilePaths: [
					"/assets/images/Media_extracted/minimap/1x1.texture",
					"/assets/images/Media_extracted/minimap/1x1.texture"
				]
			} ),
		/path/
	);
});

test("minimap catalog commits complete coverage atomically and disposes pending work", async () => {
	const { createMinimapResources } = await import( "../../src/engine/runtime/ui/hud/minimap.ts" );
	let id = 0, result = null;
	const cancelled = [];
	const assets = {
		available: () => 4,
		request: () => ++id,
		take: () => {
			const r = result;
			result = null;
			return r;
		},
		cancel: id => cancelled.push( id )
	};
	const owner = createMinimapResources( assets, "https://fixture.invalid" );
	owner.step( false, true );
	assert.equal( owner.art(), undefined );
	const catalog = await readPublishedAssetBytes( "/assets/data/mission-dungeon-minimap.json" );
	result = { kind: "bytes", buffer: Uint8Array.from( catalog ).buffer };
	assert.equal( owner.step( false, true ), true );
	assert.ok( defined( owner.art() ).size > 0 );
	owner.dispose();
	assert.equal( owner.art(), undefined );
	const other = createMinimapResources( assets, "https://fixture.invalid" );
	other.step( false, true );
	other.dispose();
	// Each owner has a retail and a later floor catalogue and the dungeon pages:
	// the first owner left the last two pending, the second all three.
	assert.deepEqual( cancelled, [ 2, 3, 4, 5, 6 ] );
});

/*
================
questMarkerTargets
================
*/
test("quest marker targets are the tracked quest's own until the tracker row widens them", () => {
	const quests = [
		{ refId: 11, targetIds: [ 101, 102 ] },
		{ refId: 22, targetIds: [ 102, 201 ] },
		{ refId: 33, targetIds: [] }
	];
	// Off (native): only the tracked quest contributes; an untracked or
	// absent journal contributes nothing.
	assert.deepEqual( questMarkerTargets( quests, 22, false ), [ 102, 201 ] );
	assert.deepEqual( questMarkerTargets( quests, 0, false ), [] );
	assert.deepEqual( questMarkerTargets( undefined, 22, false ), [] );
	// On (port-only #840): every active quest contributes, each id once in
	// journal order, tracked or not.
	assert.deepEqual( questMarkerTargets( quests, 0, true ), [ 101, 102, 201 ] );
	assert.deepEqual( questMarkerTargets( quests, 22, true ), [ 101, 102, 201 ] );
	assert.deepEqual( questMarkerTargets( undefined, 0, true ), [] );
});

test("a riding party member is marked where its transport carries it, not where it mounted", async () => {
	const { rosterPositions } = await import( "../../src/engine/foundation/ui/minimap-markers.ts" );
	const local = { regionId: 25000, x: 100, y: 0, z: 100, angle: 0 };
	const social = {
		self: 1,
		members: [ { id: 2, name: "[AI]Trader_Jin", war: 0x10001, region: 25000, x: 10, y: 0, z: 10 } ]
	};
	const entities = [
		{ gid: 2, kind: "player", name: "[AI]Trader_Jin", regionId: 25000, x: 10, y: 0, z: 10, mountedOn: 77 },
		{ gid: 77, kind: "cos", name: "", regionId: 25000, x: 900, y: 0, z: 800 }
	];
	const [row] = rosterPositions( local, { fortress: { worldId: 0x10001 }, social }, entities );
	assert.equal( row?.x, 900 );
	assert.equal( row?.z, 800 );
});
