/*
===========================================================================

macro-party-revive.test.mjs - requests through the real social and Macro owners

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { macroReplay } from "../helpers/sro-macro-frames.mjs";

const { createGameplay } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/gameplay.ts"
);
const { defaultHuntBlock } = await import( "../../src/engine/foundation/gameplay/sro-macro.ts" );
const { experimentalOptions, experimentalGameplay } = await import(
	"../../src/engine/foundation/ui/experimental-options.ts"
);

const frame = ( opcode, ...bytes ) => ({ opcode, payload: Uint8Array.from( bytes ) });
const member = id => [ 0x37, id, 0, 0, 0, 1, 0, 65 + id, 115, 7, 0, 0, 20, 0x9a, 1, 1, 10, 0, 0, 0, 20, 0, 0, 0, 0, 0 ];

/*
================
fixture
================
*/
function fixture( enabled = true, huntOn = 1, mode = 2 ) {
	const replies = [];
	const game = createGameplay( packet => {
		if ( packet.opcode === 0x3393 ) replies.push( [ ...packet.payload ] );
	} );
	game.bootstrap( { character: { name: "B", hp: 100, maxHp: 100 } } );
	game.worldReady();
	game.seed( {
		gid: 1,
		name: "B",
		refObjId: 1907,
		kind: "local-player",
		regionId: 257,
		x: 300,
		y: 0,
		z: 310,
		heading: 0,
		appearanceState: [ 1, 0, 0 ]
	} );
	const enable = on =>
		game.experimental( experimentalGameplay( experimentalOptions( {
			sroMacro: true,
			macroPartyRevive: on
		} ) ) );
	enable( enabled );
	const hunt = defaultHuntBlock();
	hunt[4] = mode;
	game.receive( macroReplay( { huntOn, hunt } ), 0 );
	game.receive( frame( 0xb0d5, 1, 1, 0, 0, 0 ), 0 );
	game.receive( frame( 0x35d6, 3, 1, 0, 0, 0, 0, 2, ...member( 1 ), ...member( 2 ) ), 0 );
	const life = ( value, now ) => game.receive( frame( 0x3122, 1, 0, 0, 0, 0, value ), now );
	const offer = ( now, caster = 2, type = 4 ) => game.receive( frame( 0x3393, type, caster, 0, 0, 0 ), now );
	return { game, enable, replies, life, offer };
}

test("party revive answers once per death, pauses on the third and leaves manual consent usable", () => {
	const { game, replies, life, offer } = fixture();
	life( 2, 1 );
	offer( 2 );
	assert.deepEqual( replies, [ [ 1, 1 ] ] );
	assert.equal( game.take()?.social?.resurrection, undefined );
	offer( 3 );
	assert.equal( replies.length, 1 );
	life( 1, 4 );
	life( 2, 5 );
	offer( 6 );
	assert.equal( replies.length, 2 );
	life( 1, 7 );
	life( 2, 8 );
	offer( 9 );
	assert.equal( replies.length, 2 );
	assert.equal( game.take()?.social?.resurrection?.gid, 2 );
	game.command( { kind: "resurrection-consent", accept: true }, 10, undefined );
	assert.equal( replies.length, 3 );
	life( 1, 11 );
	life( 2, 120001 );
	offer( 120002 );
	assert.equal( replies.length, 4 );
	game.dispose();
});

test("manual, disabled, outsider, self, alive and Mutation offers never get automatic consent", () => {
	for (
		const options of [
			{ enabled: false },
			{ hunt: 0 },
			{ mode: 0 },
			{ mode: 1 },
			{ caster: 3 },
			{ caster: 1 },
			{ alive: true },
			{ type: 8 }
		]
	) {
		const { game, enable, replies, life, offer } = fixture( options.enabled, options.hunt, options.mode );
		if ( !options.alive ) life( 2, 1 );
		offer( 2, options.caster, options.type );
		enable( true );
		game.receive( frame( 0xb0d5, 1, 1, 0, 0, 0 ), 3 );
		assert.deepEqual( replies, [], JSON.stringify( options ) );
		assert.equal( game.take()?.social?.resurrection?.gid, options.caster ?? 2 );
		game.dispose();
	}
});
