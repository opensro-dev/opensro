import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const { innPoint, innClip, innLocal, passagePath, passageRoute, roomAt } = await import(
	"../../src/engine/foundation/gameplay/tavern-walk.ts"
);
const { regionRelativeXZ } = await import( "../../src/engine/foundation/world/world-space.ts" );

/** @returns {import("../../src/engine/contracts/navigation").GroundPickQuery} */
function pick( p, x, z, y ) {
	const [u, v] = regionRelativeXZ( p.regionId, innPoint( x, z, y ) );
	return {
		terrainDepth: null,
		originRegion: p.regionId,
		ray: { start: [ u - 30, y + 100, v + 60 ], delta: [ 90, -300, -180 ] }
	};
}
function click( p, x, z, y ) {
	return passageRoute( p, pick( p, x, z, y ) );
}
function walk( start, path ) {
	assert.ok( path?.length, JSON.stringify( innLocal( start ) ) );
	let p = start;
	for ( const step of path ) {
		const wire = { ...step, x: Math.trunc( step.x ), z: Math.trunc( step.z ) };
		const end = innClip( p, wire );
		assert.ok( end && end.x === wire.x && end.z === wire.z, JSON.stringify( { start, p, wire, end } ) );
		p = end;
	}
	return p;
}

test("the river entrance stair route clears the east column even when the walker turns early", () => {
	const start = { regionId: 0x609c, x: 246, z: 22, y: 230, angle: 0 };
	const path = passagePath( start, "stairs" );
	const a = innLocal( start ), b = innLocal( path[0] );
	const length = Math.hypot( b.x - a.x, b.z - a.z );
	for ( let i = 0; i <= length * 10; i++ ) {
		const t = i / (length * 10);
		assert.ok(
			Math.abs( a.x + (b.x - a.x) * t - 9 ) > 1.9 ||
				Math.abs( a.z + (b.z - a.z) * t + 24 ) > 1.9
		);
	}
	const loft = walk( start, path );
	assert.equal( loft.y, 295 );
	assert.equal( walk( loft, passagePath( loft, "stairs" ) ).y, 230 );
});

test("clicks on each door and the stair run use the same walking legs as the world markers", () => {
	for (
		const [door, start, x, z] of /** @type {const} */ ([
			[ "front", innPoint( -40, 26, 230 ), 14, -3 ],
			[ "west", innPoint( -76, -17, 230 ), -55, -17 ]
		])
	) {
		let p = start;
		for (
			const [kind, u, v, y, room] of /** @type {const} */ ([
				[ door, x, z, 230, 1 ],
				[ "stairs", -8, -39, 245, 2 ],
				[ "stairs", 8, -47, 285, 1 ],
				[ door, x, z, 230, 0 ]
			])
		) {
			const path = click( p, u, v, y );
			assert.deepEqual( path, passagePath( p, kind ) );
			p = walk( p, path );
			assert.equal( roomAt( p ), room );
		}
	}
});
test("west exit clears the bar and screen from both sides of the lower hall", () => {
	for ( const [x, z] of [ [ 39, -19 ], [ -20.82, -10 ], [ -52, -9 ], [ -42, -42 ] ] ) {
		const start = innPoint( x, z, 230 );
		const end = walk( start, passagePath( start, "west" ) );
		assert.ok( innLocal( end ).x < -55 );
	}
});
test("adjacent walls, rails and ordinary floor clicks don't start an automatic walk", () => {
	const p = innPoint( 14, -18, 230 );
	for ( const [x, z] of [ [ 2, -3 ], [ -55, -23 ], [ 12, -16 ], [ -9, -31 ] ] ) {
		assert.equal( click( p, x, z, 230 ), undefined );
	}
	assert.deepEqual( passagePath( innPoint( -73, -17, 230 ), "stairs" ), [] );
});

test("the gameplay worker starts the same approach on a stair click and a stair marker", async () => {
	const { createGameplay } = await import(
		"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
	);
	const local = {
		...innPoint( 14, -17, 230 ),
		gid: 12,
		refObjId: 1907,
		heading: 0,
		kind: "player",
		name: "Guest",
		appearanceState: [ 1, 0, 0 ]
	};
	function movement( command ) {
		const sent = [];
		const game = createGameplay( f => sent.push( f ) );
		game.bootstrap( { simulationProtocolVersion: 1, boat: 1 } );
		game.seed( local );
		game.command( command, 10, undefined, local );
		game.step( 12, local );
		game.dispose();
		assert.equal( sent[0]?.opcode, 9 );
		return sent[0].payload;
	}
	assert.deepEqual(
		movement( { kind: "ground-move", query: pick( local, -8, -39, 245 ) } ),
		movement( { kind: "inn-walk", passage: "stairs" } )
	);
});

test("short rails leave both landings open and protect both sides of the incline", () => {
	for ( const [x, h] of [ [ -18, 230 ], [ 16, 295 ] ] ) {
		const a = innPoint( x, -42, h ), b = innPoint( x, -31, h );
		walk( a, [ b, a ] );
	}
	for ( const z of [ -35, -49 ] ) {
		const end = innLocal( defined( innClip( innPoint( 0, -42, 265 ), innPoint( 0, z, 265 ) ) ) );
		assert.ok( Math.abs( end.z + 42 ) <= 5.26 );
	}
});
