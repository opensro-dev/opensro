/*
===========================================================================

crafting.test.mjs - the shard's recipes, crafting's packets and the batch

The published recipes are refused whole when one is malformed. The requests
and answers are the later client's (0x7534, 0x7538, 0xB534, 0xB538, 0x3535),
and the worker's owner keeps what is learned and the running batch (#4575).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { craftRecipe, NPC } from "../helpers/craft-recipes.mjs";
const { craftTeacher, publishedCraftRecipes } = await import(
	"../../src/engine/foundation/gameplay/craft-recipes.ts"
);
const { CRAFT_ANSWER_TIMEOUT_MS, createCrafting } = await import(
	"../../src/engine/runtime/simulation/worker/session/world/gameplay/crafting/crafting.ts"
);

const LESSON = 0x7534;
const LESSON_ANSWER = 0xb534;
const CRAFT = 0x7538;
const CRAFT_ANSWER = 0xb538;
const LEARNED = 0x3535;
// Recipe 1's id and code as both requests carry them.
const RECIPE_ONE = [ 1, 0, 0, 0, 7, 0, ...Buffer.from( "MK_RC_1" ) ];
// One finished piece: the stone in bag slot 20, and what was used of 13.
const MADE = [ 1, 1, 1, 1, 20, 1, 0, 1, 13, 35, 0 ];
const FAILED = [ 1, 1, 0, 0, 1, 13, 30, 0 ];

/*
================
frame
================
*/
const frame = ( opcode, bytes ) => ({ opcode, payload: Uint8Array.from( bytes ) });

/*
================
crafter

An owner that knows two recipes.
================
*/
function crafter() {
	const crafting = createCrafting();
	crafting.setRecipes( publishedCraftRecipes( [ craftRecipe( 1 ), craftRecipe( 2 ) ] ) );
	return crafting;
}

/*
================
sent
================
*/
function sent( request ) {
	assert.ok( request );
	return [ request.opcode, ...request.payload ];
}

test("published recipes are read whole or refused", () => {
	const rows = [ craftRecipe( 1 ), craftRecipe( 2, { wait: 10800 } ) ];
	assert.deepEqual( publishedCraftRecipes( rows ), rows );
	assert.deepEqual( publishedCraftRecipes( undefined ), [] );
	for (
		const bad of [
			[],
			[ craftRecipe( 0 ) ],
			[ craftRecipe( 1, { name: 5 } ) ],
			[ craftRecipe( 1, { materials: [] } ) ],
			[ craftRecipe( 1, { seconds: 256 } ) ],
			[ craftRecipe( 1, { wait: 0 } ) ],
			[ craftRecipe( 1, { lessons: { [NPC]: -1 } } ) ],
			[ craftRecipe( 1, { results: [ { refObjId: 1, name: "a", amount: 1, chance: 1.5 } ] } ) ]
		]
	) assert.throws( () => publishedCraftRecipes( bad ), /Invalid craft recipe/ );
});

test("an NPC teaches when a recipe names it", () => {
	const rows = [ craftRecipe( 1, { lessons: { [NPC]: 0 } } ) ];
	assert.equal( craftTeacher( rows, NPC ), true, "a free lesson is a lesson" );
	assert.equal( craftTeacher( rows, "NPC_CH_SMITH" ), false );
	assert.equal( craftTeacher( rows, undefined ), false );
	assert.equal( craftTeacher( rows, "toString" ), false );
});

test("a shard without recipes shows nothing of crafting", () => {
	assert.equal( createCrafting().view(), null );
});

test("learning asks for the recipe and keeps the answer", () => {
	const crafting = crafter();
	assert.equal( crafting.receive( frame( LEARNED, [ 1, 2, 0, 0, 0, 0, 0, 0, 0 ] ), 0 ), true );
	assert.deepEqual( crafting.view()?.craft.learned, [ 2 ] );
	const request = crafting.request( { kind: "craft-learn", gid: 0x0102, recipe: 1 }, 0 );
	assert.deepEqual( sent( request ), [ LESSON, 2, 1, 0, 0, ...RECIPE_ONE ] );
	crafting.receive( frame( LESSON_ANSWER, [ 1, ...RECIPE_ONE ] ), 0 );
	assert.deepEqual( crafting.view()?.craft.learned, [ 2, 1 ] );
	assert.deepEqual( crafting.takeNotice(), {
		key: "UIIT_STT_MK_RC_LEARN_CONFIRM",
		value: 0,
		text: "Stone 1"
	} );
	assert.equal( crafting.takeNotice(), null, "a line prints once" );
});

test("a batch counts its pieces and ends with the last", () => {
	const crafting = crafter();
	const start = crafting.request( { kind: "craft-start", recipe: 1, slots: [ 13, 14 ], count: 2 }, 1000 );
	assert.deepEqual( sent( start ), [ CRAFT, 1, ...RECIPE_ONE, 2, 13, 14, 2 ] );
	assert.deepEqual( crafting.view()?.craft.batch, { recipe: 1, count: 2, done: 0, pieceStartedAtMs: 1000 } );
	assert.equal(
		crafting.request( { kind: "craft-start", recipe: 2, slots: [ 13 ], count: 1 }, 1100 ),
		null,
		"one batch at a time"
	);
	crafting.receive( frame( CRAFT_ANSWER, MADE ), 2000 );
	assert.equal( crafting.takeNotice(), null, "a made piece has no line of its own" );
	assert.deepEqual( crafting.view()?.craft.batch, { recipe: 1, count: 2, done: 1, pieceStartedAtMs: 2000 } );
	crafting.receive( frame( CRAFT_ANSWER, FAILED ), 3000 );
	assert.equal( crafting.takeNotice()?.text, "Made 1", "a failed piece names what failed" );
	assert.equal( crafting.view()?.craft.batch, null );
});

test("stopping and a refusal end the batch, a refused lesson does not", () => {
	const crafting = crafter(),
		start = () => crafting.request( { kind: "craft-start", recipe: 1, slots: [ 13 ], count: 9 }, 0 );
	assert.equal( crafting.request( { kind: "craft-stop" }, 0 ), null, "nothing to stop" );
	start();
	assert.deepEqual( sent( crafting.request( { kind: "craft-stop" }, 0 ) ), [ CRAFT, 2 ] );
	crafting.receive( frame( LESSON_ANSWER, [ 2, 0x04, 0x88 ] ), 0 );
	assert.equal( crafting.takeNotice()?.key, "UIIT_MSG_MK_ERR_CANT_LEARN_RECIPE_NOT_ENOUTH_COST" );
	assert.ok( crafting.view()?.craft.batch );
	crafting.receive( frame( CRAFT_ANSWER, [ 1, 2 ] ), 0 );
	assert.equal( crafting.takeNotice()?.key, "UIIT_MSG_MK_MAKE_CANCEL" );
	assert.equal( crafting.view()?.craft.batch, null );
	start();
	crafting.receive( frame( CRAFT_ANSWER, [ 2, 0x10, 0x88 ] ), 0 );
	assert.equal( crafting.takeNotice()?.key, "UIIT_MSG_MK_ERR_NOT_ENOUGH_SLOT" );
	assert.equal( crafting.view()?.craft.batch, null );
});

test("a batch without an answer is given up", () => {
	const crafting = crafter(), late = 1000 + CRAFT_ANSWER_TIMEOUT_MS;
	crafting.request( { kind: "craft-start", recipe: 1, slots: [ 13 ], count: 1 }, 0 );
	assert.equal( crafting.step( late - 1 ), false );
	assert.equal( crafting.step( late ), true );
	assert.equal( crafting.view()?.craft.batch, null );
});

test("answers of a wrong length are refused, other packets left alone", () => {
	const crafting = crafter();
	for (
		const bad of [
			frame( CRAFT_ANSWER, [ 1, 1, 1, 1, 20, 1, 0 ] ),
			frame( CRAFT_ANSWER, [ 2, 0x10 ] ),
			frame( LESSON_ANSWER, [ 1, 1, 0, 0, 0, 9, 0, 65 ] ),
			frame( LEARNED, [ 2, 1, 0, 0, 0, 0, 0, 0, 0 ] )
		]
	) assert.throws( () => crafting.receive( bad, 0 ), /Invalid/ );
	assert.equal( crafting.receive( frame( 0x3013, [ 1 ] ), 0 ), false );
});

test("another character starts with nothing learned", () => {
	const crafting = crafter();
	crafting.receive( frame( LEARNED, [ 1, 2, 0, 0, 0, 0, 0, 0, 0 ] ), 0 );
	crafting.request( { kind: "craft-start", recipe: 1, slots: [ 13 ], count: 1 }, 0 );
	crafting.clear();
	assert.deepEqual( crafting.view()?.craft, { learned: [], waits: [], batch: null } );
});

test("the server's list says which recipe waits, and a refusal names it", () => {
	const crafting = crafter();
	crafting.receive( frame( LEARNED, [ 2, 1, 0, 0, 0, 10, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0 ] ), 500 );
	assert.deepEqual( crafting.view()?.craft, {
		learned: [ 1, 2 ],
		waits: [ { recipe: 1, endsAtMs: 10500 } ],
		batch: null
	} );
	crafting.receive( frame( CRAFT_ANSWER, [ 2, 0x08, 0x88 ] ), 600 );
	assert.equal( crafting.takeNotice()?.key, "UIIT_MSG_MK_ERR_CANT_MAKE" );
});
