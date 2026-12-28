/*
===========================================================================

notice-box-hud.test.mjs - which notice box is up, and what its buttons send

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createNoticeBoxHud, NOTICE_TITLE_ID } = await import( "../../src/engine/runtime/ui/hud/notice-box-hud.ts" );

const CONFIRM = "notice-dialog-confirm";
const CANCEL = "notice-dialog-cancel";
const copy = key => "<" + key + ">";
const ANSWERS = { confirmLabel: "YES", confirmChat: "/do", cancelLabel: "NO", cancelChat: "/keep" };

/*
================
boxed

A notice that opens a box, titled by its sequence.
================
*/
const boxed = ( sequence, more = {} ) => ({
	sequence,
	key: "",
	value: 0,
	dialog: { title: "T" + sequence, lines: [ "A", "B" ], ...more }
});

/*
================
view
================
*/
const view = ( notices, phase = "world", localGid = 1 ) => /** @type {any} */ ({
	session: { phase },
	gameplay: { localGid, notices }
});

test("a notice with a dialog opens its box once", () => {
	const hud = createNoticeBoxHud();
	assert.equal( hud.read( view( [ { sequence: 1, key: "K", value: 0 } ] ) ), false );
	assert.deepEqual( [ hud.visible(), hud.box( copy ) ], [ false, null ] );
	assert.equal( hud.read( view( [ boxed( 2 ) ] ) ), true );
	assert.deepEqual( hud.box( copy ), {
		title: "<T2>",
		lines: [ "<A>\n<B>" ],
		yes: CONFIRM,
		no: CANCEL,
		single: "confirm",
		words: undefined,
		dragId: NOTICE_TITLE_ID
	} );
	assert.equal( hud.read( view( [ boxed( 2 ) ] ) ), false, "the same notice again" );
	assert.equal( hud.visible(), true );
	assert.equal( hud.answer( CONFIRM ), "" );
	assert.equal( hud.read( view( [ boxed( 2 ) ] ) ), false );
	assert.equal( hud.visible(), false, "an answered notice stays closed" );
});

test("the newest box takes the last one's place, and a plain notice leaves it", () => {
	const hud = createNoticeBoxHud();
	assert.equal( hud.read( view( [ boxed( 1 ), boxed( 2 ), { sequence: 3, key: "K", value: 0 } ] ) ), true );
	assert.equal( hud.box( copy )?.title, "<T2>" );
	assert.equal( hud.read( view( [ { sequence: 4, key: "K", value: 0 } ] ) ), false );
	assert.equal( hud.box( copy )?.title, "<T2>" );
	assert.equal( hud.read( view( [ boxed( 3 ) ] ) ), false, "older than what was seen" );
	assert.equal( hud.read( view( [ boxed( 5 ) ] ) ), true );
	assert.equal( hud.box( copy )?.title, "<T5>" );
});

test("a notice's arguments fill its lines", () => {
	const hud = createNoticeBoxHud();
	hud.read( view( [ {
		...boxed( 1, { lines: [ "%s and %s" ] } ),
		arguments: [ "Ann", "" ],
		localizedArguments: [
			null,
			"TITLE"
		]
	} ] ) );
	assert.deepEqual( hud.box( key => key === "TITLE" ? "Master" : key )?.lines, [ "Ann and Master" ] );
});

test("each button of an answered box sends its own line", () => {
	for ( const [id, line] of [ [ CONFIRM, "/do" ], [ CANCEL, "/keep" ] ] ) {
		const hud = createNoticeBoxHud();
		hud.read( view( [ boxed( 1, { answers: ANSWERS } ) ] ) );
		const { single, words } = /** @type {any} */ (hud.box( copy ));
		assert.deepEqual( [ single, words ], [ undefined, [ "<YES>", "<NO>" ] ] );
		assert.equal( hud.answer( "chat-send" ), null );
		assert.equal( hud.visible(), true, "another control leaves the box" );
		assert.equal( hud.answer( id ), line );
		assert.equal( hud.visible(), false );
		assert.equal( hud.answer( id ), null, "a closed box answers nothing" );
	}
});

test("a box with one answer has no second button", () => {
	const hud = createNoticeBoxHud();
	hud.read( view( [ boxed( 1, { answers: { confirmLabel: "YES", confirmChat: "/do" } } ) ] ) );
	assert.equal( hud.box( copy )?.single, "confirm" );
	assert.equal( hud.box( copy )?.words?.[0], "<YES>" );
	assert.equal( hud.answer( CANCEL ), null );
	assert.equal( hud.visible(), true );
});

test("leaving the world closes the box; only a new login counts from the start", () => {
	const hud = createNoticeBoxHud();
	hud.read( view( [ boxed( 4 ) ] ) );
	assert.equal( hud.read( view( [ boxed( 5 ) ], "loading" ) ), false );
	assert.equal( hud.visible(), false );
	assert.equal( hud.read( view( [ boxed( 4 ) ] ) ), false, "the same character's old notice" );
	hud.read( view( [], "signed-out", 0 ) );
	assert.equal( hud.read( view( [ boxed( 1 ) ] ) ), true );
});

test("a held box is neither shown nor answered, and comes back", () => {
	const hud = createNoticeBoxHud();
	hud.read( view( [ boxed( 1, { answers: ANSWERS } ) ] ) );
	hud.hold( true );
	assert.deepEqual( [ hud.visible(), hud.box( copy ), hud.answer( CONFIRM ) ], [ false, null, null ] );
	hud.hold( false );
	assert.equal( hud.visible(), true );
	assert.equal( hud.answer( CONFIRM ), "/do" );
});
