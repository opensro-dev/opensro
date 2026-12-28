/*
===========================================================================

amount-box.test.mjs - the count and gold boxes, drawn

The boxes run with painters that only note what they are asked to draw. Both
place an item window, a line to type in and two answers; the gold box is
named by what the gold is for.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { LETTER_WIDTH, painted } from "../helpers/noted-paint.mjs";
const { drawGoldAmount, drawStackCount } = await import( "../../src/engine/runtime/ui/hud/amount-box.ts" );

const WHITE = "white";
const COUNT_LABEL_COLOR = [ 239 / 255, 218 / 255, 164 / 255, 1 ], NAME_COLOR = [ 238 / 255, 218 / 255, 164 / 255, 1 ];
const IDLE = { focused: false, selection: [ 0, 0 ], caretVisible: true };
const VIEW = { field: "field", confirm: "yes", cancel: "no", amount: "12", busy: false, cursor: IDLE };
const STACK = { ...VIEW, name: "Bolt", icon: "bolt.png", held: 250 };

/*
================
opened

Draws one box. Its places are from the box's corner.
================
*/
function opened( draw, view ) {
	const { calls, frame, control } = painted( ( at, paint ) => {
		at.white = WHITE;
		at.text.quads = ( value, rect, clip, color, style ) => [ { value, rect, clip, color, style } ];
		draw( at, paint, view );
	} );
	const [[{ frame: box }, caption]] = calls.messageChrome;
	const inside = ( [x, y, w, h] ) => [ x - box[0], y - box[1], w, h ];
	const field = control( view.field );
	return {
		caption,
		size: box.slice( 2 ),
		lines: frame.quads.map( q => ({ ...q, rect: inside( q.rect ), clip: inside( q.clip ) }) ),
		images: calls.image.map( i => [ i.path.split( "/" ).at( -1 ), ...inside( i.r ) ] ),
		field: { ...field, rect: inside( field.rect ) },
		answers: calls.button.map( b => ({ ...b, x: b.x - box[0], y: b.y - box[1] }) ),
		marks: (calls.rect ?? []).map( m => ({ ...m, r: inside( m.r ), clip: inside( m.clip ) }) )
	};
}
const count = more => opened( drawStackCount, { ...STACK, ...more } );
const gold = more => opened( drawGoldAmount, { ...VIEW, use: "drop", ...more } );
const typing = ( selection, caretVisible = false ) => ({ focused: true, selection, caretVisible });

test("the count box shows the stack, how many it holds and the count typed", () => {
	const { caption, size, lines, images, field } = count();
	assert.equal( caption, "UIIT_STT_INPUT_BOX" );
	assert.deepEqual( size, [ 300, 183 ] );
	assert.deepEqual( images, [
		[ "msgbox_itemwindow.texture", 18, 44, 48, 48 ],
		[ "msgbox_iteminfo_3.texture", 73, 44, 212, 48 ],
		[ "msgbox_quantity.texture", 223, 102, 42, 24 ],
		[ "bolt.png", 25, 51, 32, 32 ]
	] );
	assert.deepEqual( lines.map( l => [ l.value, l.color, ...l.rect, l.style.hAlign, l.style.vAlign ] ), [
		[ "Bolt", NAME_COLOR, 77, 47, 202, 19, 1, 1 ],
		[ "UIIT_MSG_MSGBOX_DIVIDE_CURRENT_ITEM", WHITE, 77, 68, 202, 19, 1, 1 ],
		[ "UIIT_MSG_MSGBOX_CURRENT_COUNT", WHITE, 34, 106, 64, 19, 1, 0 ],
		[ "UIIT_MSG_MSGBOX_DIVIDE_COUNT", COUNT_LABEL_COLOR, 153, 106, 64, 19, 1, 0 ],
		[ "250", WHITE, 105, 106, 41, 19, 0, 0 ],
		[ "12", WHITE, 230, 107, 28, 14, 1, 1 ]
	] );
	assert.deepEqual( lines.at( -2 )?.clip, [ 105, 106, 41, 19 ], "a count too long for its place is cut" );
	assert.deepEqual( [ lines.at( -1 )?.clip, lines.at( -1 )?.style.overflow ], [ [ 230, 107, 28, 14 ], "clip" ] );
	assert.deepEqual( field, {
		id: "field",
		label: "UIIT_MSG_MSGBOX_DIVIDE_COUNT",
		kind: "text",
		value: "12",
		rect: [ 230, 107, 28, 14 ],
		maxLength: 5,
		textAlign: "center",
		textInsets: [ 0, 0, 0, 0 ]
	} );
});

test("a stack without a picture leaves its window empty", () => {
	assert.equal( count( { icon: null } ).images.length, 3 );
});

test("the gold box shows the coins and the sum, ending before its field's side", () => {
	const { caption, size, lines, images, field } = gold();
	assert.equal( caption, "UIIT_STT_CONFIRM_BOX" );
	assert.deepEqual( size, [ 308, 148 ] );
	assert.deepEqual( images, [
		[ "msgbox_itemwindow.texture", 18, 44, 48, 48 ],
		[ "mini_gold_icon.texture", 25, 51, 32, 32 ],
		[ "msgbox_iteminfo.texture", 73, 44, 212, 48 ]
	] );
	assert.deepEqual( lines.map( l => [ l.value, ...l.rect, l.style?.hAlign, l.style?.vAlign ] ), [
		[ "UIIT_STT_AMOUNT_MONEY", 73, 51, 212, 12, 1, 0 ],
		[ "UIIT_STT_GOLD", 255, 72, 23, 12, undefined, undefined ],
		[ "12", 128, 71, 105, 14, 2, 0 ]
	] );
	assert.deepEqual( lines.at( -1 )?.clip, [ 128, 71, 107, 14 ] );
	assert.deepEqual( [ field.rect, field.maxLength, field.textAlign ], [ [ 128, 71, 107, 14 ], 20, "right" ] );
	assert.deepEqual( field.textInsets, [ 0, 0, 2, 0 ], "the browser's caret stops where the drawn sum does" );
});

test("the gold box is named by what the gold is for", () => {
	const words = use => {
		const { lines, answers, field } = gold( { use } );
		assert.equal( field.label, lines[0].value );
		return [ lines[0].value, answers[0].value, answers[1].value ];
	};
	const plain = [ "UIIT_STT_AMOUNT_MONEY", "UIIT_CTL_CONFIRM", "UIIT_CTL_CANCEL" ];
	for ( const use of [ "drop", "exchange", "stake" ] ) assert.deepEqual( words( use ), plain );
	assert.deepEqual( words( "deposit" ), [ "UIIT_STT_DEPOSITMONEY", "UIIT_STT_DEPOSIT", "UIIT_CTL_CANCEL" ] );
	assert.deepEqual( words( "withdraw" ), [ "UIIT_STT_WITHDRAWMONEY", "UIIT_STT_WITHDRAW", "UIIT_CTL_CANCEL" ] );
});

test("a waiting bag greys the confirm alone", () => {
	for ( const box of [ count, gold ] ) {
		assert.deepEqual( box().answers.map( b => !!b.disabled ), [ false, false ] );
		assert.deepEqual( box( { busy: true } ).answers.map( b => !!b.disabled ), [ true, false ] );
	}
	const placed = ( { answers } ) => answers.map( b => [ b.id, b.x, b.y, b.width, b.clientTop ] );
	assert.deepEqual( placed( count() ), [ [ "yes", 71, 143, 76, 6 ], [ "no", 151, 143, 76, 6 ] ] );
	assert.deepEqual( placed( gold() ), [ [ "yes", 123, 101, 76, undefined ], [ "no", 203, 101, 76, undefined ] ] );
	assert.equal( count().answers[0].value, "UIIT_CTL_CONFIRM" );
});

test("the caret and the selection stand where the text does", () => {
	const amount = "1234", width = amount.length * LETTER_WIDTH;
	const starts = { count: 230 + (28 - width) / 2, gold: 128 + 105 - width };
	const marks = ( box, cursor ) => box( { amount, cursor } ).marks.map( m => [ m.r[0], m.r[2] ] );
	for ( const [box, left] of /** @type {const} */ ([ [ count, starts.count ], [ gold, starts.gold ] ]) ) {
		const chosen = [ left + LETTER_WIDTH, 2 * LETTER_WIDTH ];
		assert.deepEqual( marks( box, typing( [ 1, 3 ] ) ), [ chosen ] );
		assert.deepEqual( marks( box, typing( [ 3, 1 ] ) ), [ chosen ], "a selection made backwards" );
		assert.deepEqual( marks( box, typing( [ 1, 3 ], true ) )[1], [ left + 3 * LETTER_WIDTH, 2 ] );
		assert.deepEqual( marks( box, typing( [ 9, 9 ], true ) ), [ [ left + width, 2 ] ], "past the end" );
		assert.deepEqual( marks( box, typing( [], true ) ), [ [ left, 2 ] ], "no selection yet" );
		assert.deepEqual( marks( box, { ...typing( [ 1, 3 ], true ), focused: false } ), [] );
	}
	const [selected, caret] = count( { amount, cursor: typing( [ 1, 3 ], true ) } ).marks;
	assert.deepEqual( [ selected.color, caret.color ], [ [ .2, .4, .7, .5 ], WHITE ] );
	for ( const mark of [ selected, caret ] ) {
		assert.deepEqual( [ mark.r[1], mark.r[3], mark.clip ], [ 107, 14, [ 230, 107, 28, 14 ] ] );
	}
});
