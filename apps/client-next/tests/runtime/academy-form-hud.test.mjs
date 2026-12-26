/*
===========================================================================

academy-form-hud.test.mjs - the form that lists an Academy for matching

What opening, filling in and confirming the form does, and that it takes no
input once its window is away.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createAcademyFormHud } = await import( "../../src/engine/runtime/ui/hud/academy-form-hud.ts" );

const OWN = { id: 9, kind: 2, detail: "Mine" };
const DRAWN = [ { id: "academy-join" }, { id: "academy-form-confirm" } ];

/*
================
fixture

The form with its window up, and what it sent and let go of.
================
*/
/** @param {{ own?: object | null }} [given] */
function fixture( { own = null } = {} ) {
	const sent = [], state = { open: true, blurs: 0 };
	const hud = createAcademyFormHud( {
		open: () => state.open,
		own: () => /** @type {any} */ (own),
		send: command => sent.push( command ),
		blur: () => state.blurs++
	} );
	const input = ( event, composing = false ) => hud.modalInput( event, composing, /** @type {any} */ (DRAWN) );
	const key = ( code, composing = false ) => input( { kind: "key", code }, composing );
	return { hud, sent, state, key, input };
}

test("a listing is sent with its kind and title, and one without a title stays open", () => {
	const { hud, sent, state, key } = fixture();
	assert.equal( key( "Enter" ), false, "a closed form takes no key" );
	hud.activate( "academy-register" );
	assert.deepEqual( hud.form(), { recruit: 1, detail: "" } );
	key( "Enter" );
	assert.deepEqual( [ hud.shown(), sent.length ], [ true, 0 ] );
	hud.edit( "academy-form-detail", "x".repeat( 60 ) );
	assert.equal( hud.form().detail.length, 50 );
	hud.edit( "academy-form-detail", "Join us" );
	hud.activate( "academy-form-kind:2" );
	key( "Enter", true );
	assert.equal( sent.length, 0, "Enter that ends a composition sends nothing" );
	key( "Enter" );
	assert.deepEqual( sent, [ { kind: "academy-register", recruit: 2, detail: "Join us" } ] );
	assert.deepEqual( [ hud.shown(), state.blurs ], [ false, 1 ] );
});

test("a change starts from the own listing, and Escape or Cancel drops it", () => {
	const { hud, sent, key } = fixture( { own: OWN } );
	hud.activate( "academy-modify" );
	assert.deepEqual( hud.form(), { recruit: 2, detail: "Mine" } );
	key( "Escape" );
	assert.equal( hud.shown(), false );
	hud.activate( "academy-modify" );
	hud.activate( "academy-form-cancel" );
	assert.deepEqual( [ hud.shown(), sent ], [ false, [] ] );
	hud.activate( "academy-modify" );
	hud.activate( "academy-form-confirm" );
	assert.deepEqual( sent, [ { kind: "academy-modify", recruit: 2, detail: "Mine" } ] );
});

test("a form whose window is away takes no input and sends nothing", () => {
	const { hud, sent, state, key } = fixture( { own: OWN } );
	hud.activate( "academy-modify" );
	state.open = false;
	assert.deepEqual( [ key( "Enter" ), key( "Escape" ), hud.shown(), sent ], [ false, false, false, [] ] );
	hud.activate( "academy-form-kind:1" );
	hud.activate( "academy-form-confirm" );
	hud.activate( "academy-form-cancel" );
	assert.equal( hud.edit( "academy-form-detail", "late" ), true, "the field is still this form's" );
	assert.deepEqual( sent, [] );
	state.open = true;
	assert.deepEqual( [ hud.shown(), hud.form() ], [ true, { recruit: 2, detail: "Mine" } ] );
	const covered = hud.modalInput( { kind: "key", code: "Enter" }, false, [] );
	assert.deepEqual( [ covered, sent ], [ false, [] ], "nor one that another box covers" );
	hud.close();
	assert.equal( hud.shown(), false );
});

test("the open form keeps clicks, scrolls and typing from what is behind it", () => {
	const { hud, input: taken } = fixture();
	hud.activate( "academy-register" );
	assert.deepEqual( [
		taken( { kind: "scroll", x: 0, y: 0, delta: 1 } ),
		taken( { kind: "activate", id: "academy-join" } ),
		taken( { kind: "edit", id: "chat", value: "x" } ),
		taken( { kind: "activate", id: "academy-form-kind:2" } ),
		taken( { kind: "focus", id: null } )
	], [ true, true, true, false, false ] );
	assert.deepEqual( [ hud.activate( "academy-delete" ), hud.edit( "chat", "x" ) ], [ false, false ] );
});
