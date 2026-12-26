/*
===========================================================================

party-form-hud.test.mjs - the boxes over the Party Matching window

What opening, filling in and confirming the record form and the automatic
join do, and which command each sends.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createPartyFormHud } = await import( "../../src/engine/runtime/ui/hud/party-form-hud.ts" );

const STRINGS = {
	UIIT_MSG_PARTYMATCH_RECORD_DEFAULT1: "Hunt!",
	UIIT_MSG_PARTYMATCH_RECORD_DEFAULT3: "Quest!",
	UIIT_MSG_PARTYMATCH_RECORD_ERROR_TITLE: "no title",
	UIIT_MSG_PARTYMATCH_RECORD_ERROR_LEVEL: "bad level"
};
/** @type {any} */
const DRAWN = [ { id: "party-form-confirm" }, { id: "party-answer:1" } ];
const OWN = { purpose: 1, min: 7, max: 88, title: "Mine" };

/*
================
fixture

A level 40 player without a job suit, with what the hud sent, printed and
let go of.
================
*/
/** @param {{ game?: object, options?: number, listed?: object[] }} [given] */
function fixture( { game = {}, options = 3, listed = [] } = {} ) {
	const sent = [], messages = [], state = { levelCap: 90, inventory: [], progression: { level: 40 }, ...game };
	const counts = { blurs: 0 };
	const hud = createPartyFormHud( {
		game: () => /** @type {any} */ (state),
		strings: () => STRINGS,
		options: () => options,
		listed: () => /** @type {any} */ (listed),
		send: command => sent.push( command ),
		message: text => messages.push( text ),
		blur: () => counts.blurs++
	} );
	return { hud, sent, messages, counts };
}

test("a new record starts on the whole level range and the purpose's own title", () => {
	const { hud, sent, counts } = fixture( { options: 5 } );
	assert.equal( hud.activate( "party-match:18" ), true );
	assert.deepEqual( hud.state().form, { purpose: 0, min: "1", max: "90", title: "Hunt!" } );
	hud.activate( "party-form-purpose:1" );
	assert.equal( hud.state().form.title, "Quest!" );
	hud.activate( "party-form-purpose:2" );
	assert.equal( hud.state().form.purpose, 1, "a purpose of another job is refused" );
	hud.activate( "party-form-confirm" );
	assert.deepEqual( sent, [ {
		kind: "party-match-register",
		registration: { party: 0, type: 5, purpose: 1, min: 1, max: 90, title: "Quest!" }
	} ] );
	assert.equal( hud.dialog(), null );
	assert.equal( counts.blurs, 1 );
});

test("changing the own record keeps its values and a typed title", () => {
	const { hud, sent } = fixture( { game: { partyMatching: { own: OWN } } } );
	hud.activate( "party-match:19" );
	assert.deepEqual( hud.state().form, { purpose: 1, min: "7", max: "88", title: "Mine" } );
	hud.activate( "party-form-purpose:0" );
	assert.equal( hud.edit( "party-form-min", "1x2345" ), true );
	assert.deepEqual( hud.state().form, { purpose: 0, min: "123", max: "88", title: "Mine" } );
	hud.edit( "party-form-min", "9" );
	hud.activate( "party-form-confirm" );
	assert.equal( sent[0].kind, "party-match-modify" );
	assert.deepEqual( [ sent[0].registration.min, sent[0].registration.title ], [ 9, "Mine" ] );
});

test("a form that cannot be recorded says why and stays open", () => {
	const wrong = [
		[ { title: "" }, "no title" ],
		[ { title: "", min: "" }, "no title" ],
		[ { min: "0" }, "bad level" ],
		[ { min: "" }, "bad level" ],
		[ { max: "91" }, "bad level" ],
		[ { min: "50", max: "20" }, "bad level" ]
	];
	for ( const [typed, message] of wrong ) {
		const { hud, sent, messages, counts } = fixture();
		hud.activate( "party-match:18" );
		for ( const [key, value] of Object.entries( typed ) ) hud.edit( "party-form-" + key, value );
		hud.activate( "party-form-confirm" );
		assert.deepEqual( [ messages, sent, hud.dialog(), counts.blurs ], [ [ message ], [], "register", 0 ] );
	}
});

test("the automatic join sends the listings that fit the choices", () => {
	const row = ( id, extra ) => ({ id, purpose: 0, race: 0, type: 7, min: 1, max: 90, ...extra });
	const listed = [
		row( 1 ),
		row( 2, { race: 1 } ),
		row( 3, { type: 3 } ),
		row( 4, { min: 41 } ),
		row( 5, { type: 6 } )
	];
	const { hud, sent } = fixture( { options: 4, listed } );
	hud.activate( "party-match:17" );
	hud.activate( "party-form-confirm" );
	assert.deepEqual( sent.pop(), { kind: "party-match-auto", ids: [ 1, 2 ] } );
	hud.activate( "party-match:17" );
	hud.activate( "party-form-auto:exp:1" );
	hud.activate( "party-form-confirm" );
	assert.deepEqual( sent.pop(), { kind: "party-match-auto", ids: [ 5 ] }, "the party's open invitation counts too" );
	assert.equal( hud.dialog(), null );
});

test("deleting asks first, and Cancel only closes", () => {
	const { hud, sent, counts } = fixture();
	hud.activate( "party-match:20" );
	hud.activate( "party-form-cancel" );
	assert.deepEqual( [ hud.dialog(), sent, counts.blurs ], [ null, [], 1 ] );
	hud.activate( "party-match:20" );
	hud.activate( "party-form-confirm" );
	assert.deepEqual( [ hud.dialog(), sent ], [ null, [ { kind: "party-match-delete" } ] ] );
	hud.activate( "party-form-confirm" );
	assert.equal( sent.length, 1, "a closed box confirms nothing" );
});

test("an answer names the asker's request, and nothing is sent without one", () => {
	const asked = fixture( { game: { partyMatching: { request: { a: 7, b: 42 } } } } ), quiet = fixture();
	asked.hud.activate( "party-answer:2" );
	quiet.hud.activate( "party-answer:1" );
	assert.deepEqual( asked.sent, [ { kind: "party-match-answer", a: 7, b: 42, answer: 2 } ] );
	assert.deepEqual( quiet.sent, [] );
});

test("other controls and fields are left to their owners", () => {
	const { hud } = fixture();
	for ( const id of [ "party-match:15", "party-auto-stop", "party-settings" ] ) {
		assert.equal( hud.activate( id ), false, id );
	}
	assert.equal( hud.edit( "party-search-name", "x" ), false );
});

test("a request to join covers the open box for keys and clicks, which returns when it is gone", () => {
	/** @type {{ request: { a: number, b: number } | null }} */
	const matching = { request: null };
	const { hud, sent } = fixture( { game: { partyMatching: matching } } );
	const key = ( code, composing = false ) => hud.modalInput( { kind: "key", code }, composing, DRAWN );
	const click = id => hud.modalInput( { kind: "activate", id }, false, DRAWN );
	assert.equal( key( "Enter" ), false, "no box takes no key" );
	hud.activate( "party-match:20" );
	matching.request = { a: 7, b: 42 };
	assert.equal( hud.dialog(), "request" );
	assert.deepEqual( [ click( "party-form-confirm" ), click( "party-answer:0" ), click( "open-window:Skills" ) ], [
		true,
		false,
		true
	] );
	assert.equal( key( "Enter", true ), true, "Enter that ends a composition answers nothing" );
	assert.deepEqual( sent, [] );
	key( "Enter" );
	matching.request = { a: 8, b: 43 };
	key( "Escape" );
	assert.deepEqual( sent, [
		{ kind: "party-match-answer", a: 7, b: 42, answer: 1 },
		{ kind: "party-match-answer", a: 8, b: 43, answer: 2 }
	] );
	const hidden = hud.modalInput( { kind: "key", code: "Enter" }, false, [] );
	assert.deepEqual( [ hidden, sent.length ], [ false, 2 ], "a request that another box covers is not answered" );
	matching.request = null;
	assert.equal( hud.dialog(), "delete", "the question under it is still open" );
	assert.deepEqual( [ click( "party-answer:1" ), click( "party-form-cancel" ) ], [ true, false ] );
	key( "Escape" );
	assert.deepEqual( [ hud.dialog(), sent.length ], [ null, 2 ] );
});

test("a box keeps scrolls, drags and typing from what is behind it", () => {
	const { hud } = fixture();
	hud.activate( "party-match:18" );
	const typed = id => ({ kind: "edit", id, value: "x", start: 1, end: 1, composing: false });
	for (
		const event of [ { kind: "scroll", x: 0, y: 0, delta: 1 }, typed( "chat" ), { kind: "hover", id: "minimap" } ]
	) {
		assert.equal( hud.modalInput( /** @type {any} */ (event), false, DRAWN ), true, event.kind );
	}
	assert.equal( hud.modalInput( /** @type {any} */ (typed( "party-form-title" )), false, DRAWN ), false );
	assert.equal( hud.modalInput( /** @type {any} */ ({ kind: "focus", id: null }), false, DRAWN ), false );
});
