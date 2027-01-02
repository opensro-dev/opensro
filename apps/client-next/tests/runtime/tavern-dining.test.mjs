import { radians } from "../../src/engine/foundation/math/angles.ts";
import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
const { innPoint, innLocal, innClip } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
const { tableSeats, nearestSeat, tableRoute } = await import( "../../src/engine/foundation/gameplay/tavern-dining.ts" );
const seats = tableSeats();
const anim = (await import( "../../src/engine/foundation/animation/tavern-dining.ts" )).createDining();
const { diners, dine, tableActor } = (await import( "../../src/engine/foundation/gameplay/diners.ts" )).createDiners(
	anim
);
const { validateGeometry } = await import( "../../src/engine/foundation/rendering/geometry.ts" );
const dir = join( process.env.SRO_GENERATED_ROOT ?? "", "client-public/assets" );
const bake = join( dir, "black-gull-dining.bin" );
test("all dining seats have distinct reachable approaches outside furniture", () => {
	assert.equal( seats.length, 30 );
	for ( const [i, s] of seats.entries() ) {
		let p = innPoint( s.edge, s.room === 2 ? (s.z === -10 ? -16 : -29) : s.room ? -15 : 10, s.floor );
		const path = tableRoute( p, i );
		assert.ok( path.length, "route " + i );
		for ( const target of path ) {
			const wire = { ...target, x: Math.trunc( target.x ), z: Math.trunc( target.z ) };
			p = defined( innClip( p, wire ) );
			assert.ok( p && p.x === wire.x && p.z === wire.z, "blocked " + i );
		}
		assert.equal( nearestSeat( p ), i );
		assert.notEqual( nearestSeat( p, 15, new Set( [ i ] ) ), i );
		const local = innLocal( s.pose );
		assert.ok( Math.abs( local.x - s.edge ) < 3.5 );
	}
	assert.equal( nearestSeat( innPoint( 0, 100, 98 ), 15 ), -1 );
});
test("Blender table motion works on every local China and Europe player rig", t => {
	if ( !existsSync( bake ) ) return t.skip( "Requires the dining bake" );
	anim.loadDining( Uint8Array.from( readFileSync( bake ) ).buffer );
	for ( const mesh of anim.utensils ) validateGeometry( mesh );
	let count = 0;
	for ( const race of [ "china", "europe" ] ) {
		const root = join( dir, "char", race );
		for ( const file of readdirSync( root ).filter( f => f.endsWith( ".glb" ) ) ) {
			const b = readFileSync( join( root, file ) ),
				doc = JSON.parse( b.subarray( 20, 20 + b.readUInt32LE( 12 ) ).toString() );
			const nodes = doc.nodes.map( n => ({
				translation: [ 0, 0, 0 ],
				rotation: [ 0, 0, 0, 1 ],
				...n,
				parent: -1
			}) );
			nodes.forEach( ( n, i ) => n.children?.forEach( j => nodes[j].parent = i ) );
			for ( const type of [ "inn-bench", "inn-cushion" ] ) {
				const clip = anim.withDining( { nodes, clips: [], images: [], primitives: [] }, type ).clips[0];
				assert.ok( clip, file );
				for ( const c of clip.channels ) assert.ok( c.values.every( Number.isFinite ), file );
				const hand = clip.channels.find( c => nodes[c.node].name === "Bip01 R Hand" );
				assert.ok( hand );
				assert.notDeepEqual( hand.values.slice( 96, 100 ), hand.values.slice( 576, 580 ) );
			}
			count++;
		}
	}
	t.diagnostic( count + " player rigs" );
});
test("a confirmed meal plays for the seated character and clears on standing", t => {
	if ( !existsSync( bake ) ) return t.skip( "Requires the dining bake" );
	anim.loadDining( Uint8Array.from( readFileSync( bake ) ).buffer );
	const p = seats[8].approach,
		me = {
			...p,
			gid: 12,
			refObjId: 1,
			heading: 0,
			name: "Diner",
			kind: /** @type {const} */ ("local-player"),
			movementMode: 4
		};
	const row = diners( [ me ], 12, p, 0 ).get( 12 );
	assert.ok( row );
	const actor = {
		gid: 12,
		model: "diner",
		time: 0,
		clip: "stand",
		loop: true,
		scale: 1,
		pose: { ...p, yaw: radians( 0 ) }
	};
	dine( 12, 6, 2 );
	assert.ok( tableActor( actor, row, 2 ).time >= 7 );
	dine( 12, 61001, 3 );
	assert.equal( tableActor( actor, row, 4.5 ).time, 2.5 );
	dine( 12, 61004, 7 );
	assert.equal( tableActor( actor, row, 9 ).time, 6 );
	diners( [ { ...me, movementMode: 2 } ], 12, p, 10 );
	assert.ok( tableActor( actor, row, 10.36 ).time < 1 );
	assert.equal( diners( [ { ...me, movementMode: 2 } ], 12, p, 11 ).size, 0 );
});
test("sitting waits for arrival, requests native posture once and cancels on movement", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	for ( const cancel of [ false, true ] ) {
		const sent = [];
		const game = createGameplay( f => sent.push( f ) );
		const s = seats[10];
		const local = {
			...innPoint( s.edge, -15, 230 ),
			gid: 12,
			refObjId: 1907,
			heading: 0,
			kind: "player",
			name: "Guest",
			appearanceState: [ 1, 0, 0 ]
		};
		game.bootstrap( { simulationProtocolVersion: 1, boat: 1 } );
		game.seed( local );
		game.command( { kind: "inn-seat", seat: 8 }, 5, undefined, local );
		game.step( 6, local );
		assert.equal( sent.length, 0, "guest seat reserved" );
		game.command( { kind: "inn-seat", seat: 10 }, 10, undefined, local );
		game.step( 12, local );
		assert.equal( sent[0]?.opcode, 9 );
		if ( cancel ) game.command( { kind: "move", destination: innPoint( s.edge, -16, 230 ) }, 20, undefined, local );
		// The unconnected fixture has no server receipt. Feed its final authoritative pose.
		game.correct( { ...local, ...s.approach }, 300 );
		for ( let now = 350; now <= 4000; now += 50 ) game.step( now, local );
		assert.equal(
			sent.filter( f => f.opcode === 0x7017 && f.payload[0] === 4 ).length,
			cancel ? 0 : 1,
			JSON.stringify( sent.map( f => f.opcode ) )
		);
		game.dispose();
	}
});

test("the long table blocks walking through it and all eight places connect to door and dock", async () => {
	const { pierRoute, passagePath } = await import( "../../src/engine/foundation/gameplay/tavern-walk.ts" );
	const walk = ( p, path ) => {
		assert.ok( path.length );
		for ( const q of path ) {
			const wire = { ...q, x: Math.trunc( q.x ), z: Math.trunc( q.z ) };
			p = innClip( p, wire );
			assert.ok( p && p.x === wire.x && p.z === wire.z, "blocked at " + JSON.stringify( innLocal( q ) ) );
		}
		return p;
	};
	for ( let id = 22; id < 30; id++ ) {
		const s = seats[id];
		assert.equal( s.room, 0 );
		assert.equal( s.z, 9.25 + 3.5 * Math.floor( (id - 22) / 2 ) );
		assert.ok( Math.abs( s.edge - (id % 2 ? .82 : -10.82) ) < .001 );
		assert.ok( Math.abs( innLocal( defined( innClip( s.approach, seats[id ^ 1].approach ) ) ).x + 5 ) >= 5 );
		for (
			const origin of [
				innPoint( 14, 4.5, 230 ),
				innPoint( 14, 32, 230 ),
				seats[id ^ 1].approach,
				seats[2].approach
			]
		) {
			const arrival = walk( origin, tableRoute( origin, id ) );
			assert.equal( nearestSeat( arrival ), id );
		}
		const door = walk( s.approach, passagePath( s.approach, "front" ) );
		assert.ok( innLocal( door ).z < -3 );
		const berth = walk( s.approach, pierRoute( s.approach, true ) );
		assert.ok( Math.abs( innLocal( berth ).z - 139.8 ) < .3 );
	}
});
