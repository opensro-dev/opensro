/*
===========================================================================

remote-deck-correction.test.mjs - another mover's server position on a deck

A player's report: pets walked under the Shipwreck's deck until they were
summoned again. Their stop packets crossed from one placed object of the
ship to the next, and the client took the terrain under the deck instead
of the height the packet carried.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { mesh, product } from "../helpers/navigation-fixture.mjs";
const { createNavigation } = await import( "../../src/engine/foundation/navigation/clipper.ts" );
const { createEntityMotion } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/entities/motion/motion.ts"
);
const REGION = 257;
// Two decks stand side by side at this height, each 100 wide, with no
// link between them. The terrain lies at 0.
const DECK_Y = 10;
const DECK_WIDTH = 100;
const PET = 7;
const RUN_SPEED = 120;
const SOURCED_DESTINATION_BYTES = 28;
/*
================
pet

A pet standing on the first deck.
================
*/
/** @returns {import("../../src/engine/contracts/world.ts").EntityState} */
function pet( y = DECK_Y ) {
	return {
		gid: PET,
		refObjId: 6201,
		kind: "cos",
		name: "",
		regionId: REGION,
		x: 80,
		y,
		z: 50,
		heading: 0,
		walkSpeed: 50,
		runSpeed: RUN_SPEED,
		movementMode: 3
	};
}
/*
================
twoDecks
================
*/
function twoDecks() {
	const navigation = createNavigation();
	const objects = [ 0, DECK_WIDTH ].map( x => ({ x, y: 0, z: 0, yaw: 0, mesh: mesh( DECK_Y ) }) );
	navigation.install( REGION, { ...product( REGION ), objects } );
	return createEntityMotion(
		( pose, reference, cursor ) => navigation.surface( pose, reference, undefined, cursor ),
		navigation.clip
	);
}
/*
================
at
================
*/
function at( x, y ) {
	return { regionId: REGION, x, y, z: 50, angle: 0 };
}
/*
================
movement

A destination walk (0xB738) that names where it starts.
================
*/
function movement( from, to ) {
	const p = Buffer.alloc( SOURCED_DESTINATION_BYTES );
	p.writeUInt32LE( PET );
	p[4] = 1;
	p.writeUInt16LE( REGION, 5 );
	p.writeInt16LE( to.x, 7 );
	p.writeInt16LE( to.y, 9 );
	p.writeInt16LE( to.z, 11 );
	p[13] = 1;
	p.writeUInt16LE( REGION, 14 );
	p.writeFloatLE( from.x, 16 );
	p.writeFloatLE( from.y, 20 );
	p.writeFloatLE( from.z, 24 );
	return p;
}

test("a stop on the next deck keeps the height the server sent", () => {
	const motion = twoDecks();
	assert.equal( motion.correct( pet(), at( 90, DECK_Y ), 0 ).y, DECK_Y );
	assert.equal( motion.correct( pet(), at( 130, DECK_Y ), 0 ).y, DECK_Y );
});

test("a progress sample and a walk on the next deck keep that height too", () => {
	assert.equal( twoDecks().source( pet(), at( 130, DECK_Y ), 0 ).y, DECK_Y );
	const path = twoDecks().receive( movement( at( 130, DECK_Y ), at( 160, DECK_Y ) ), pet(), 0 );
	assert.equal( path.from.y, DECK_Y );
});

test("a pet shown under the deck comes back up with its next stop", () => {
	assert.equal( twoDecks().correct( pet( 0 ), at( 80, DECK_Y ), 0 ).y, DECK_Y );
});

test("a pet the server has on the ground below the deck stays there", () => {
	assert.equal( twoDecks().correct( pet( 0 ), at( 60, 0 ), 0 ).y, 0 );
});

test("a walk that reaches the point keeps its own deck, whatever height came with it", () => {
	const motion = twoDecks();
	motion.correct( pet(), at( 80, DECK_Y ), 0 );
	motion.receive( movement( at( 80, DECK_Y ), at( 95, DECK_Y ) ), pet(), 0 );
	const walked = defined( motion.step( 50 ).at( -1 ) );
	assert.equal( walked.y, DECK_Y );
	assert.equal( motion.correct( { ...pet(), ...walked }, at( 92, 3 ), 60 ).y, DECK_Y );
});
