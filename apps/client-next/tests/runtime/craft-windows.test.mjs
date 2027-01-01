/*
===========================================================================

craft-windows.test.mjs - the three craft windows' state and drawing

An NPC teaches its recipes after asking the price, the recipes window opens
the craft window on the picked one, and the craft window takes materials,
counts pieces and runs a batch (#4575). Drawn on the later client's own
layouts (helpers/craft-layouts.mjs).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { craftLayouts } from "../helpers/craft-layouts.mjs";
import { bagRow, craftGame, craftRecipe, FIRE, FIRE_TWO, ICE, NPC, STONE } from "../helpers/craft-recipes.mjs";
import { painted } from "../helpers/noted-paint.mjs";
const { createCraftHud } = await import( "../../src/engine/runtime/ui/hud/craft-hud.ts" );
const { drawCraftWindows } = await import( "../../src/engine/runtime/ui/hud/craft-windows.ts" );
const { craftMaterialLines, craftPieces, placeCraftItem } = await import(
	"../../src/engine/foundation/ui/craft-staging.ts"
);
const { publishedCraftRecipes } = await import( "../../src/engine/foundation/gameplay/craft-recipes.ts" );
const { ALCHEMY_BODY, benchDrop, benchPick } = await import( "../../src/engine/foundation/ui/bench-slots.ts" );

const TEACHER = { gid: 77, name: "Yangyun", codename: NPC };
const LAYOUTS = craftLayouts();

/*
================
drawn

What a craft window draws: its texts, controls and item cells.
================
*/
function drawn( panel, hud, game, nowMs = 0 ) {
	const edits = /** @type {any[]} */ ([]);
	const result = /** @type {any} */ (painted( ( frame, draw ) =>
		drawCraftWindows( frame, draw, {
			panel,
			hud,
			game,
			nowMs,
			layout: name => LAYOUTS[name],
			itemSlots: /** @type {any} */ ({}),
			iconPath: icon => icon ?? null,
			edit: ( node, _x, _y, id, value ) => edits.push( { id, value, rect: node.rect } )
		} )
	));
	const ops = result.calls.paintWindowOp ?? [];
	return {
		title: result.calls.windowBox?.[0].title,
		captions: ops.filter( op => op.kind === "text" ),
		texts: ops.filter( op => op.kind === "text" ).map( op => op.value ),
		controls: ops.filter( op => op.kind === "button" ),
		images: ops.filter( op => op.kind === "image" ),
		scrollbars: result.calls.paintScrollbarOp ?? [],
		items: (result.calls.nativeItem ?? []).map( call => call.id ),
		edits
	};
}

/*
================
readyToCraft

The craft window on recipe 1 with both materials in it.
================
*/
function readyToCraft( game = craftGame() ) {
	const hud = createCraftHud();
	hud.press( "craft-row:1", game, null );
	assert.deepEqual( hud.press( "craft-use", game, null ), { open: "Craft" } );
	hud.press( "craft-give:13", game, null );
	hud.press( "craft-give:14", game, null );
	return hud;
}

test("an NPC's window lists its lessons and asks before it takes the gold", () => {
	const hud = createCraftHud(), game = craftGame();
	assert.deepEqual( hud.press( "craft-lesson-open", game, TEACHER ), { open: "Craft lesson" } );
	assert.deepEqual( hud.press( "craft-learn", game, null ), { refusal: "UIIT_MSG_MK_ERR_NOT_CHOICE_RECIPE" } );
	hud.press( "craft-row:1", game, null );
	assert.deepEqual( hud.press( "craft-learn", game, null ), {
		refusal: "UIIT_MSG_MK_ERR_ALREADY_LEARNED_RECIPE"
	} );
	hud.press( "craft-row:2", game, null );
	assert.equal( hud.question( game, key => key ), null );
	hud.press( "craft-learn", game, null );
	const question = hud.question( game, key => key === "UIIT_STT_MK_RC_LEARN_1" ? "costs %d" : key );
	assert.deepEqual( question?.lines, [ "Stone 2", "UIIT_STT_MK_RC_LEARN", "costs 80000" ] );
	assert.deepEqual( hud.press( "craft-learn-yes", game, null ), {
		command: { kind: "craft-learn", gid: 77, recipe: 2 }
	} );
	assert.equal( hud.question( game, key => key ), null, "answered" );
});

test("the lesson window marks what is known and what the level is short of", () => {
	const hud = createCraftHud(), game = craftGame();
	hud.press( "craft-lesson-open", game, TEACHER );
	const all = drawn( "Craft lesson", hud, game );
	assert.equal( all.title, "Yangyun" );
	const rows = all.controls.filter( op => op.id.startsWith( "craft-row:" ) ).map( op => op.id );
	assert.deepEqual( rows, [ "craft-row:1", "craft-row:2" ], "recipe 3 is taught nowhere" );
	assert.ok( all.texts.includes( "UIIT_PORT_CRAFT_KNOWN" ) );
	const level = all.captions.find( op => op.value === "UIIT_STT_LEVEL 64" );
	assert.ok( level.color[0] > level.color[1], "red at level 30" );
	hud.press( "craft-hide-known", game, null );
	const fresh = drawn( "Craft lesson", hud, game );
	assert.equal( fresh.texts.includes( "Stone 1" ), false );
	assert.equal( fresh.texts.includes( "Stone 2" ), true );
});

test("the recipes window folds, scrolls and says when nothing is learned", () => {
	const recipes = Array.from( { length: 20 }, ( _, i ) => craftRecipe( i + 1 ) );
	const hud = createCraftHud();
	const game = craftGame( {
		craftRecipes: recipes,
		craft: { learned: recipes.map( r => r.id ), waits: [], batch: null }
	} );
	const first = drawn( "Craft recipes", hud, game );
	assert.ok( first.texts.includes( "UIIT_STT_ALCHEMY" ) );
	const { rect, page, total } = first.scrollbars[0];
	assert.equal( total, 21, "the folder's title is a row" );
	assert.equal( first.controls.filter( op => op.id.startsWith( "craft-row:" ) ).length, page - 1 );
	const wheel = delta =>
		hud.pointer( /** @type {any} */ ({ kind: "scroll", x: rect[0] - 50, y: rect[1] + 50, delta }), game );
	assert.equal( wheel( 1 ), true );
	assert.equal( drawn( "Craft recipes", hud, game ).texts.includes( "UIIT_STT_ALCHEMY" ), false );
	for ( let i = 0; i < 40; i++ ) wheel( 1 );
	assert.equal( hud.state( game ).firstRow, total - page, "the last page is the end" );
	assert.equal( hud.pointer( /** @type {any} */ ({ kind: "scroll", x: 0, y: 0, delta: 1 }), game ), false );
	hud.press( "craft-fold:1", game, null );
	assert.equal( drawn( "Craft recipes", hud, game ).scrollbars.length, 0 );

	const none = craftGame( { craft: { learned: [], waits: [], batch: null } } );
	assert.deepEqual( createCraftHud().press( "craft-use", none, null ), { refusal: "UIIT_MSG_MK_ERR_NOTEXITS_RC" } );
});

test("several pages of recipes start folded, each under its own title", () => {
	const recipes = [
		craftRecipe( 1 ),
		craftRecipe( 2, { tab: 3 } ),
		craftRecipe( 3, { tab: 8 } ),
		craftRecipe( 4, { tab: 3 } )
	];
	const game = craftGame( { craftRecipes: recipes, craft: { learned: [ 1, 2, 3, 4 ], waits: [], batch: null } } );
	const hud = createCraftHud();
	const listed = () =>
		drawn( "Craft recipes", hud, game ).controls.map( op => op.id ).filter( id => /^craft-(fold|row):/.test( id ) );
	assert.deepEqual( listed(), [ "craft-fold:1", "craft-fold:3", "craft-fold:8" ] );
	hud.press( "craft-fold:3", game, null );
	assert.deepEqual( listed(), [ "craft-fold:1", "craft-fold:3", "craft-row:2", "craft-row:4", "craft-fold:8" ] );
	assert.ok( drawn( "Craft recipes", hud, game ).texts.includes( "UIIT_STT_TRADE_HUNTER_WEAPON" ) );
	hud.press( "craft-fold:3", game, null );
	assert.equal( listed().length, 3 );
});

test("a recipe from a server before the pages stands on the first one", () => {
	const { tab: _tab, ...older } = craftRecipe( 1 );
	assert.equal( publishedCraftRecipes( [ older ] )[0].tab, 1 );
	for ( const tab of [ null, 0, 256, "1" ] ) {
		assert.throws( () => publishedCraftRecipes( [ { ...older, tab } ] ), /Invalid craft recipe/ );
	}
});

test("a dismantling recipe takes one of many pieces under one caption", () => {
	const [recipe] = publishedCraftRecipes( [ {
		...craftRecipe( 1 ),
		materials: [ { one: true, caption: "ANY_WEAPON", anyOf: [ 71, 72, 73 ] }, {
			items: [ { refObjId: STONE, name: "Magic Stone", amount: 1 } ]
		} ]
	} ] );
	const inventory = [ bagRow( 13, 72, 1 ), bagRow( 14, STONE, 7 ), bagRow( 15, 73, 1 ) ];
	assert.deepEqual( craftMaterialLines( recipe, inventory, key => key ).map( line => line.text ), [
		"ANY_WEAPON ( 2 / 1 )",
		"Magic Stone ( 7 / 1 )"
	] );
	const placed = placeCraftItem( recipe, [ { slot: 14, refObjId: STONE } ], inventory[0] ).placed;
	assert.equal( craftPieces( recipe, placed, inventory ), 1 );
	assert.equal( placeCraftItem( recipe, placed, inventory[2] ).refusal, "UIIT_MSG_MK_ERR_CANT_ON_SLOT" );
	const nameless = [ { ...craftRecipe( 1 ), materials: [ { one: true, anyOf: [ 71 ] } ] } ];
	assert.throws( () => publishedCraftRecipes( nameless ), /Invalid craft recipe/ );
});

test("the craft window takes one element and every other material once", () => {
	const recipe = craftRecipe( 1 ),
		put = ( placed, slot, refObjId ) => placeCraftItem( recipe, placed, { slot, refObjId } );
	const fire = put( [], 13, FIRE ).placed;
	assert.deepEqual( fire, [ { slot: 13, refObjId: FIRE } ] );
	assert.equal( put( fire, 15, ICE ).refusal, "UIIT_MSG_MK_ERR_ELEMENT_MISMATCH" );
	assert.equal( put( fire, 17, FIRE_TWO ).refusal, "UIIT_MSG_MK_ERR_ELEMENT_MISMATCH" );
	assert.equal( put( fire, 18, FIRE ).refusal, "UIIT_MSG_MK_ERR_CANT_ON_SLOT" );
	assert.equal( put( fire, 16, 999 ).refusal, "UIIT_MSG_MK_ERR_WRONG_MATERAL" );
	assert.equal( put( fire, 6, STONE ).refusal, "UIIT_MSG_MK_ERR_WRONG_MATERAL", "worn items are no materials" );
	assert.equal(
		placeCraftItem( undefined, [], { slot: 13, refObjId: FIRE } ).refusal,
		"UIIT_MSG_MK_ERR_NOT_CHOICE_RECIPE"
	);
	const both = put( fire, 14, STONE ).placed;
	assert.equal( craftPieces( recipe, both, [ bagRow( 13, FIRE, 40 ), bagRow( 14, STONE, 7 ) ] ), 3 );
	assert.equal( craftPieces( recipe, fire, [ bagRow( 13, FIRE, 40 ) ] ), 0, "the stone is missing" );
	assert.equal( craftPieces( recipe, both, [ bagRow( 13, FIRE, 5000 ), bagRow( 14, STONE, 5000 ) ] ), 250 );
});

test("the material lines count the bag, elements by degree", () => {
	const inventory = [ bagRow( 13, FIRE, 4 ), bagRow( 15, ICE, 3 ), bagRow( 20, ICE, 3 ), bagRow( 6, STONE, 9 ) ];
	const lines = craftMaterialLines( craftRecipe( 1 ), inventory, () => "any (%d)" );
	assert.deepEqual( lines, [
		{ text: "any (1) ( 6 / 5 )", enough: true },
		{ text: "any (2) ( 0 / 10 )", enough: false },
		{ text: "Magic Stone ( 0 / 2 )", enough: false }
	] );
});

test("a batch asks for no more pieces than the stacks make", () => {
	const game = craftGame(),
		hud = readyToCraft( game ),
		start = count => ({
			command: { kind: "craft-start", recipe: 1, slots: [ 13, 14 ], count }
		});
	assert.deepEqual( hud.press( "craft-make", game, null ), start( 1 ) );
	hud.edit( "2a" );
	assert.deepEqual( hud.press( "craft-make", game, null ), start( 2 ) );
	hud.edit( "999" );
	assert.deepEqual( hud.press( "craft-make", game, null ), start( 3 ) );
	hud.edit( "" );
	assert.deepEqual( hud.press( "craft-make", game, null ), start( 1 ) );
	assert.deepEqual( hud.press( "craft-make-all", game, null ), start( 3 ) );
	hud.press( "craft-more", game, null );
	assert.equal( hud.state( game ).count, "3" );
	hud.press( "craft-fewer", game, null );
	assert.equal( hud.state( game ).count, "2" );
	hud.press( "craft-slot:14", game, null );
	assert.deepEqual( hud.press( "craft-make", game, null ), { refusal: "UIIT_MSG_MK_ERR_CONDITION" } );
});

test("a stack that left the bag leaves its slot", () => {
	const game = craftGame(), hud = readyToCraft( game );
	hud.reconcile( [ bagRow( 13, STONE, 1 ), bagRow( 14, STONE, 5 ) ] );
	assert.deepEqual( hud.state( game ).placed, [ { slot: 14, refObjId: STONE } ] );
});

test("a running batch only stops, and leaving the window stops it", () => {
	const game = craftGame(), hud = readyToCraft( game );
	const busy = { ...game, craft: { ...game.craft, batch: { recipe: 1, count: 3, done: 1, pieceStartedAtMs: 1000 } } };
	assert.deepEqual( hud.press( "craft-make", busy, null ), { refusal: "UIIT_MSG_MK_ERR_CANT_ACTION" } );
	assert.deepEqual( hud.press( "craft-slot:13", busy, null ), { refusal: "UIIT_MSG_MK_ERR_CANT_ACTION" } );
	assert.deepEqual( hud.press( "craft-stop", busy, null ), { command: { kind: "craft-stop" } } );
	const window = drawn( "Craft", hud, busy, 1500 );
	assert.ok( window.texts.includes( "( 1 / 3 )" ) );
	assert.equal( window.controls.some( op => op.id === "craft-make" ), false, "greyed" );
	const gauge = window.images.find( op => op.path.includes( "making_progress" ) );
	assert.equal( gauge.rect[2], 165, "half of the authored 330" );
	assert.deepEqual( hud.panelChanged( "Craft", "", busy ), { kind: "craft-stop" } );
	assert.deepEqual( hud.state( busy ).placed, [] );
	assert.deepEqual(
		hud.panelChanged( "Craft", "", game ),
		{ kind: "craft-stop" },
		"one just started is not shown yet"
	);
	assert.equal( hud.panelChanged( "Craft recipes", "", busy ), null );
});

test("the craft window draws its materials, count and close button", () => {
	const game = craftGame(), hud = readyToCraft( game ), window = drawn( "Craft", hud, game );
	assert.deepEqual( window.items, [ "craft-slot:13", "craft-slot:14" ] );
	assert.deepEqual( window.edits.map( edit => [ edit.id, edit.value ] ), [ [ "craft-count", "1" ] ] );
	assert.ok( window.texts.includes( "Made 1" ) );
	assert.ok( window.controls.some( op => op.id === "toggle-window:Craft" ) );
	assert.equal( window.images.some( op => op.path.includes( "making_progress" ) ), false );
});

test("nothing draws for another panel or on a shard that does not craft", () => {
	const hud = createCraftHud();
	assert.equal( drawn( "Inventory", hud, craftGame() ).title, undefined );
	assert.equal( drawn( "Craft", hud, craftGame( { craft: undefined } ) ).title, undefined );
	assert.equal( hud.press( "craft-use", craftGame( { craft: undefined } ), null ), null );
});

test("a bag item goes to the open bench only", () => {
	assert.equal( benchDrop( "Craft", "craft-empty:3", 15 ), "craft-give:15" );
	assert.equal( benchDrop( "Alchemy", "alchemy-fuse", 15 ), "alchemy-slot:15" );
	assert.equal( benchDrop( "Alchemy", ALCHEMY_BODY, 15 ), "alchemy-slot:15", "the window's bare parts" );
	assert.equal( benchDrop( "Craft", ALCHEMY_BODY, 15 ), null );
	assert.equal( benchDrop( "Alchemy", "craft-empty:3", 15 ), null );
	assert.equal( benchDrop( "Inventory", "slot:20", 15 ), null );
	assert.equal( benchPick( "Craft", "slot:15" ), "craft-give:15" );
	assert.equal( benchPick( "Craft", "avatar-slot:1" ), null );
	assert.equal( benchPick( "Shop", "slot:15" ), null );
});

test("a recipe that waits shows the time left and makes one piece", () => {
	const recipe = craftRecipe( 1, { tab: 9, wait: 10800 } );
	const game = craftGame( {
		craftRecipes: [ recipe ],
		craft: { learned: [ 1 ], waits: [ { recipe: 1, endsAtMs: 3_726_000 } ], batch: null }
	} );
	const list = drawn( "Craft recipes", createCraftHud(), game, 1000 );
	assert.ok( list.texts.includes( "UIIT_PORT_CRAFT_SIEGE" ), "the siege engines have a page of their own" );
	assert.ok( list.texts.includes( "01:02:05" ) );
	const hud = readyToCraft( game );
	assert.ok( drawn( "Craft", hud, game, 1000 ).texts.includes( "01:02:05" ) );
	assert.ok( !drawn( "Craft", hud, game, 3_726_000 ).texts.includes( "00:00:00" ), "the wait is over" );
	const order = /** @type {any} */ (hud.press( "craft-make-all", game, null ));
	assert.equal( order?.command?.count, 1 );
});
