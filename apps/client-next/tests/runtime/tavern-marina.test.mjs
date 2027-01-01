import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { berths: berthPositions, berthIndex, landingAt, innLocal, innPoint, innClip, pierRoute, dockingCourse, parked } =
	await import(
		"../../src/engine/foundation/gameplay/tavern-walk.ts"
	);
const berths = berthPositions();
const { captainPose } = await import( "../../src/engine/foundation/gameplay/ship-deck.ts" );
const { worldDelta } = await import( "../../src/engine/foundation/world/world-space.ts" );
const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
test("Ten berths meet their own plank, tavern and each other", () => {
	assert.equal( berths.length, 10 );
	for ( const [i, ship] of berths.entries() ) {
		assert.equal( berthIndex( ship ), i );
		const edge = captainPose( ship, {
			mode: "walk",
			wheel: 0,
			walking: false,
			yaw: Math.PI / 4,
			x: 51,
			z: 0,
			facing: 0
		}, 0 );
		const plank = landingAt( ship );
		assert.ok( Math.hypot( ...worldDelta( edge, plank ), edge.y - plank.y ) < 1 );
		for ( const [id, dest] of [ ...berths, undefined ].entries() ) {
			let p = plank;
			for ( const goal of pierRoute( p, !!dest, id ) ) {
				const next = innClip( p, goal );
				assert.ok(
					next && Math.hypot( ...worldDelta( next, goal ), goal.y - next.y ) < .05,
					`from ${i} to ${id} at ${JSON.stringify( innLocal( p ) )} to ${JSON.stringify( innLocal( goal ) )}`
				);
				p = next;
			}
			if ( dest ) assert.ok( Math.hypot( ...worldDelta( p, landingAt( dest ) ) ) < .01 );
			else assert.ok( innLocal( p ).z < 12 );
		}
		let p = innPoint( 36, 82, 50 );
		for ( const goal of dockingCourse( p, i ) ) {
			assert.ok( Math.hypot( ...worldDelta( p, goal ) ) < 1000 );
			p = goal;
		}
		assert.ok( parked( p ) );
		assert.equal( berthIndex( p ), i );
	}
});
test("A canceled reservation cannot steer the captain later", () => {
	const sent = [];
	const game = createGameplay( frame => sent.push( frame ) );
	const local = {
		...innPoint( 36, 82, 50 ),
		gid: 12,
		refObjId: 1907,
		heading: 0,
		kind: "player",
		name: "Ship",
		appearanceState: [ 1, 0, 0 ]
	};
	game.bootstrap( { simulationProtocolVersion: 1, boat: 2 } );
	game.seed( local );
	game.command( { kind: "dock" }, 10, undefined, local );
	const req = sent.at( -1 ).payload;
	assert.equal( req[4], 0xe2 );
	const reply = Uint8Array.of( ...req.slice( 5 ), 7 );
	game.receive( { opcode: 0x3feb, payload: reply }, 15 );
	assert.equal( game.take()?.berth, 7 );
	game.command( { kind: "boat-helm" }, 20, undefined, local );
	game.receive( { opcode: 0x3feb, payload: reply }, 30 );
	assert.equal( game.take()?.berth, undefined );
});

test("Only canvas between the quay camera and the player obstructs the view", async () => {
	const { sailsObscurePier } = await import( "../../src/engine/foundation/rendering/treasure-ship.ts" );
	const { identity } = await import( "../../src/engine/foundation/rendering/world-math.ts" );
	const m = identity();
	for ( const z of [ -190, -70, 0, 95, 184 ] ) {
		const ray = { start: [ -180, 215, z ], delta: [ 300, -170, 0 ] };
		assert.ok( sailsObscurePier( ray, m ) );
		assert.ok( !sailsObscurePier( { ...ray, delta: [ 100, -90, 0 ] }, m ) );
	}
	m[12] = 420;
	assert.ok( !sailsObscurePier( { start: [ -180, 215, 0 ], delta: [ 300, -170, 0 ] }, m ) );
});

test("Docking from the river skips duplicate turning points on the west crossing", () => {
	for ( const [i] of berths.entries() ) {
		let from = innPoint( 220, 88, 50 );
		for ( const goal of dockingCourse( from, i ) ) {
			const d = Math.hypot( ...worldDelta( from, goal ) );
			assert.ok( d >= 1 && d <= 1000 );
			from = goal;
		}
		assert.equal( berthIndex( from ), i );
	}
});
