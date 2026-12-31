/*
===========================================================================

rebirth-box.test.mjs - when the death box is up, and what it shows

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { LETTER_WIDTH, painted, PLACED } from "../helpers/noted-paint.mjs";
const { fortressBootstrap } = await import( "../../src/engine/foundation/gameplay/fortress.ts" );
const { createRebirthHud, standsWhereItFell } = await import( "../../src/engine/runtime/ui/hud/rebirth-hud.ts" );
const { drawRebirthBox, REBIRTH_TITLE_ID } = await import( "../../src/engine/runtime/ui/hud/rebirth-box.ts" );

const ME = 1;
const OTHER = 2;
const SESSION = { phase: "world" };
const HAPPENED = "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_1";
const QUESTION = "UIIT_MSG_MSGBOX_ASK_SELF_REBIRTH_2";
const POINT = "UIIT_MSG_MSGBOX_REBIRTH_POINT_BUTTON";
const STANDING = "UIIT_MSG_MSGBOX_REBIRTH_STANDING_BUTTON";
const HELP = "UIIT_MSG_MSGBOX_REBIRTH_HELP_BUTTON";

/*
================
world

What the box's owner reads: LIFE, the vitals' death state and the place.
================
*/
function world( /** @type {any} */ { life = 2, struck = false, phase = "world", ...game } = {} ) {
	return /** @type {any} */ ({
		session: phase === "world" ? SESSION : { phase },
		entities: [ { gid: ME, appearanceState: [ life ] } ],
		gameplay: { localGid: ME, vitals: [ { gid: ME, deathState: struck } ], ...game }
	});
}

/*
================
upAt

Whether the box is up at each of the given times of one unchanged world.
================
*/
function upAt( view, ...times ) {
	const hud = createRebirthHud();
	return times.map( now => {
		hud.step( view, now );
		return hud.visible();
	} );
}

/*
================
opened

A box that is up, and the world it is up in.
================
*/
function opened() {
	const hud = createRebirthHud(), view = world( { struck: true } );
	hud.step( view, 0 );
	hud.step( view, 3000 );
	assert.equal( hud.visible(), true );
	return { hud, view };
}

test("the box comes 3 s after the blow, or 8 s after a death without one", () => {
	assert.deepEqual( upAt( world( { struck: true } ), 0, 2999, 3000 ), [ false, false, true ] );
	assert.deepEqual( upAt( world(), 0, 7999, 8000 ), [ false, false, true ] );
	assert.deepEqual( upAt( world( { life: 1, struck: true } ), 0, 9000 ), [ false, false ] );
	const hud = createRebirthHud();
	hud.step( world( { life: 1 } ), 0 );
	assert.equal( hud.step( world(), 20000 ).changed, true );
	assert.equal( hud.step( world(), 27999 ).changed, false );
	assert.equal( hud.step( world(), 28000 ).changed, true );
});

test("the wait starts at the blow, not at the snapshots after it", () => {
	const hud = createRebirthHud();
	hud.step( world(), 0 );
	hud.step( world( { struck: true } ), 1000 );
	hud.step( world( { struck: true } ), 2000 );
	assert.equal( hud.step( world( { struck: true } ), 3999 ).changed, false );
	assert.equal( hud.step( world( { struck: true } ), 4000 ).changed, true );
	assert.equal( hud.visible(), true );
});

test("standing up closes it, and the next death starts over", () => {
	const { hud } = opened();
	const risen = hud.step( world( { life: 1 } ), 3100 );
	assert.deepEqual( [ risen.changed, risen.turned, hud.visible() ], [ true, true, false ] );
	assert.equal( hud.step( world( { struck: true } ), 3200 ).turned, true );
	assert.equal( hud.visible(), false );
	hud.step( world( { struck: true } ), 6200 );
	assert.equal( hud.visible(), true );
});

test("a lost connection keeps the box of the world it left", () => {
	for ( const phase of [ "disconnected", "reconnecting" ] ) {
		const { hud } = opened();
		hud.step( world( { struck: true, phase } ), 3100 );
		assert.equal( hud.visible(), true, phase );
	}
	const { hud } = opened();
	hud.step( world( { struck: true, phase: "characters" } ), 3100 );
	assert.equal( hud.visible(), false );
});

test("a survival death and a duel's fallen get no box", () => {
	const arena = worldId => ({
		struck: true,
		pose: { regionId: 25580 },
		fortress: { ...fortressBootstrap( {} ), worldId }
	});
	assert.deepEqual( upAt( world( arena( 30 ) ), 0, 9000 ), [ false, false ] );
	assert.deepEqual( upAt( world( arena( 0x5001f ) ), 0, 9000 ), [ false, false ] );
	assert.deepEqual( upAt( world( arena( 32 ) ), 0, 9000 ), [ false, true ] );
	assert.deepEqual( upAt( world( { ...arena( 30 ), pose: { regionId: 1 } } ), 0, 9000 ), [ false, true ] );
	assert.deepEqual( upAt( world( { struck: true, pvpDuel: { match: { phase: "reset" } } } ), 0, 9000 ), [
		false,
		false
	] );
});

test("the blow in a fortress war announces the revive count once", () => {
	const code = "FORTRESS_JANGAN", row = { id: 1, code, name: "Holder", flags: 1 };
	const fortress = {
		...fortressBootstrap( {} ),
		worldId: 7,
		worlds: [ { id: 7, code } ],
		fortresses: [ row ],
		wars: [ row ]
	};
	const hud = createRebirthHud();
	assert.equal( hud.step( world( { fortress } ), 0 ).notice, undefined );
	assert.ok( hud.step( world( { fortress, struck: true } ), 100 ).notice );
	assert.equal( hud.step( world( { fortress, struck: true } ), 200 ).notice, undefined );
	assert.equal( createRebirthHud().step( world( { struck: true } ), 0 ).notice, undefined );
});

test("only the dead player gets the box by selecting themselves", () => {
	const hud = createRebirthHud(), view = world( { struck: true } );
	hud.step( view, 0 );
	assert.equal( hud.request( OTHER, view ), false );
	assert.equal( createRebirthHud().request( ME, world( { life: 1 } ) ), false );
	assert.equal( createRebirthHud().request( 0, world( { localGid: 0 } ) ), false );
	assert.equal( hud.request( ME, null ), false );
	assert.equal( hud.request( ME, world( { struck: true, phase: "reconnecting" } ) ), false );
	assert.equal( hud.request( ME, view ), true );
	hud.step( view, 10 );
	assert.equal( hud.visible(), true );
	assert.equal( hud.request( ME, view ), false, "an open box stays as it is" );
});

test("a question retires the box and its timer until the player asks again", () => {
	const hud = createRebirthHud(), view = world( { struck: true } );
	hud.step( view, 0 );
	hud.retire();
	hud.step( view, 9000 );
	assert.equal( hud.visible(), false );
	assert.equal( hud.request( ME, view ), true );
	hud.step( view, 9010 );
	assert.equal( hud.visible(), true );
});

test("the buttons send their choice, and waiting for a rescue closes the box", () => {
	const { hud } = opened();
	assert.deepEqual( hud.choose( "rebirth-point", 11 ), { kind: "rebirth", choice: 1 } );
	assert.deepEqual( hud.choose( "rebirth-alternate", 10 ), { kind: "rebirth", choice: 2 } );
	assert.equal( hud.visible(), true );
	assert.equal( hud.choose( "rebirth-alternate", 11 ), null );
	assert.equal( hud.visible(), false );
	assert.equal( standsWhereItFell( undefined ), false );
});

/*
================
drawn

The box as drawn, and every text with its place.
================
*/
function drawn( view = {}, words = {} ) {
	return painted( ( frame, draw ) => {
		frame.copy = key => words[key] ?? key;
		frame.focus = null;
		frame.white = "white";
		frame.text.quads = ( value, rect, clip, color ) => [ { value, rect, color } ];
		Object.assign( frame, view.pointer );
		drawRebirthBox( frame, draw, { warLines: undefined, team: false, standing: false, ...view } );
	} );
}

const labels = ( { control } ) => [ control( "rebirth-point" ).label, control( "rebirth-alternate" ).label ];
const lineOf = ( { frame }, value ) => frame.quads.find( quad => quad.value === value )?.rect;
const [LEFT, TOP] = PLACED;

test("the box stands where it was placed and takes the clicks on it", () => {
	const box = drawn();
	assert.deepEqual( box.calls.windowOrigin[0].initial, [ 600, 345, 400, 210 ] );
	assert.equal( box.calls.windowOrigin[0].id, REBIRTH_TITLE_ID );
	assert.deepEqual( box.frame.blocks, [ [ LEFT, TOP, 400, 210 ] ] );
	assert.deepEqual( box.control( "rebirth-body" ).rect, [ LEFT, TOP, 400, 210 ] );
	assert.deepEqual( box.control( "rebirth-point" ).rect, [ LEFT + 22, TOP + 168, 176, 24 ] );
	assert.deepEqual( box.control( "rebirth-alternate" ).rect, [ LEFT + 202, TOP + 168, 176, 24 ] );
	assert.deepEqual( lineOf( box, QUESTION ), [ LEFT, TOP + 134, 400, 20 ] );
	assert.equal( box.calls.image[0].r.join(), [ LEFT + 128, TOP + 43, 148, 52 ].join() );
});

test("what happened is one centred line of coloured pieces", () => {
	const gold = drawn( {}, { [HAPPENED]: '<sml2>You <font color="255,255,217,83">are</font> down<br></sml2>' } );
	const [first] = gold.frame.quads.filter( quad => quad.value.startsWith( "You" ) );
	const width = "You are down".length * LETTER_WIDTH;
	assert.equal( first.rect[0], LEFT + (400 - width) / 2 );
	const [are, color] = [ lineOf( gold, "are" ), gold.frame.quads.find( quad => quad.value === "are" ).color ];
	assert.deepEqual( [ first.color, color ], [ "white", [ 1, 217 / 255, 83 / 255, 1 ] ] );
	assert.deepEqual( are, [ first.rect[0] + first.rect[2], TOP + 117, 3 * LETTER_WIDTH, 16 ] );
});

test("a fortress war shows its four lines in a taller box", () => {
	const war = drawn( { warLines: [ "A", "B", "C", "D" ] } );
	assert.deepEqual( war.control( "rebirth-body" ).rect[3], 242 );
	assert.equal( war.calls.windowOrigin[0].initial[3], 242 );
	assert.deepEqual( [ "A", "D" ].map( value => lineOf( war, value )[1] - TOP ), [ 134, 182 ] );
	assert.equal( lineOf( war, QUESTION ), undefined );
});

test("a war line too long for the box wraps, and the box grows by the rows it adds", () => {
	const sentence = "word ".repeat( 60 ).trim(), war = drawn( { warLines: [ sentence, "B", "C", "D" ] } );
	const rows = war.frame.quads.filter( quad => /^word/.test( quad.value ) );
	assert.ok( rows.length > 1, "the sentence wraps" );
	assert.equal( rows.map( quad => quad.value ).join( " " ), sentence, "no word is lost" );
	for ( const row of rows ) assert.ok( row.value.length * LETTER_WIDTH <= 352, "inside the frame" );
	const added = (rows.length - 1) * 16;
	assert.equal( war.control( "rebirth-body" ).rect[3], 242 + added );
	const body = war.control( "rebirth-body" ).rect, button = war.control( "rebirth-point" ).rect;
	assert.equal( button[1] - body[1], 200 + added, "the buttons keep under the last row" );
});

test("the captions follow a team death and the player's level", () => {
	assert.deepEqual( labels( drawn() ), [ POINT, HELP ] );
	assert.deepEqual( labels( drawn( { standing: true } ) ), [ POINT, STANDING ] );
	assert.deepEqual( labels( drawn( { team: true } ) ), [ STANDING, HELP ] );
});

test("a button shows its face for the pointer, and a held one sinks", () => {
	const face = pointer => {
		const box = drawn( { pointer } ), [x, y] = lineOf( box, POINT );
		const path = box.calls.image.find( image => image.r[0] === LEFT + 22 ).path;
		return [ path.match( /_(focus|press)/ )?.[1], x - LEFT - 22, y - TOP - 168 ];
	};
	const id = "rebirth-point";
	assert.deepEqual( face( {} ), [ undefined, 0, 6 ] );
	assert.equal( lineOf( drawn(), POINT )[3], 18 );
	// The other two faces are asked for before the pointer comes.
	assert.equal( drawn().frame.paths.filter( path => /_(focus|press)/.test( path ) ).length, 2 );
	assert.deepEqual( face( { hover: id } ), [ "focus", 0, 6 ] );
	assert.deepEqual( face( { focus: id } ), [ "focus", 0, 6 ] );
	assert.deepEqual( face( { hover: id, pressed: id } ), [ "press", 1, 7 ] );
	assert.deepEqual( face( { pressed: id } ), [ undefined, 0, 6 ] );
});
