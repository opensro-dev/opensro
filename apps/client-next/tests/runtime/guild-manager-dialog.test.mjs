/*
===========================================================================

guild-manager-dialog.test.mjs - the guild manager's boxes, drawn

The boxes run with painters that only note what they are asked to draw. The
release vote and the list of new masters share their rows and scroll bar and
differ in what a row says and does. The level-up window names the next
level's price, or that there is none. A question grows with its first text.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { layout, LETTER_WIDTH, node, painted } from "../helpers/noted-paint.mjs";
const { drawGuildElection, drawGuildLevelUp, drawGuildQuestion, drawGuildTransfer, guildManagerQuestion } =
	await import( "../../src/engine/runtime/ui/hud/guild-manager-dialog.ts" );

const YES = "guild-manager-yes", NO = "guild-manager-no";
const SHOWN = 7, FIRST_ROW = 31, ROW_PITCH = 25, ROW_X = 20;
const ROOT = node( 0, { rect: [ 0, 0, 400, 300 ] } );
// The window's corner on the 1600 x 900 screen.
const X = 600, Y = 300;
const TICK = [ 15, 7 ];
const rows = Array.from(
	{ length: SHOWN },
	( _, i ) => node( FIRST_ROW + i, { rect: [ ROW_X, i * ROW_PITCH, 200, 23 ] } )
);
const LIST = layout( node( 11 ), node( 12 ), node( 14 ), node( 22 ), node( 23 ), node( 24 ), ...rows );
const SLOT = layout( node( 10, { rect: [ ...TICK, 12, 12 ] } ), node( 11 ), node( 12 ) );
const WORDS = {
	PARAM_MINUTE: " min",
	UIIT_STT_LV_LEVEL: "Lv %d",
	UIIT_MSG_GUILD_LEVEL_UP_CONDITION: "To level %d",
	UIIT_MSG_QUESTION_GUILD_LEVEL_UP: "Raise %s to %d?",
	UIIT_CTL_GUILDWAR_COMPENSATION_01: "Take %d gold?",
	UIIT_MSG_GUILD_QUESTION_NAME_CONFIRM: "Call it %s?",
	UIIT_MSG_GUILD_QUESTION_CREATE: "Found %s?"
};
const copy = key => WORDS[key] ?? key;
const people = count => Array.from( { length: count }, ( _, i ) => ({ id: 50 + i, name: "Member" + i }) );

/*
================
opened

Draws one box. Returns the noted calls, the frame, the rows' texts in their
order, and each answer's refusal by control id.
================
*/
function opened( draw, ...view ) {
	const { calls, frame, control } = painted( ( at, paint ) => {
		at.copy = copy;
		draw( at, paint, ...view );
	} );
	const said = (calls.authoredText ?? []).map( t => t.value );
	const answers = Object.fromEntries( (calls.authoredLabeledButton ?? []).map( b => [ b.id, b.disabled ] ) );
	return { calls, frame, control, said, answers };
}

const choices = ( box, prefix ) => box.frame.controls.filter( c => c.id.startsWith( prefix ) );
const election = more =>
	opened( drawGuildElection, {
		root: ROOT,
		page: LIST,
		slot: SLOT,
		remainingMs: 119999,
		candidates: people( 9 ).map( ( { id }, i ) => ({ id, ballots: i * 2 }) ),
		members: people( 8 ),
		option: null,
		offset: 0,
		...more
	} );
const transfer = more =>
	opened( drawGuildTransfer, {
		root: ROOT,
		page: LIST,
		slot: SLOT,
		members: people( 9 ),
		chosen: undefined,
		offset: 0,
		...more
	} );

test("the vote lists seven candidates with their ballots from the first one shown", () => {
	const box = election( { offset: 2 } ), picks = choices( box, "guild-election-pick:" );
	assert.deepEqual( picks.map( c => c.id ), [ 2, 3, 4, 5, 6, 7, 8 ].map( i => "guild-election-pick:" + i ) );
	assert.deepEqual( picks[0].rect, [ X + ROW_X, Y, 221, 23 ] );
	assert.deepEqual( picks[1].rect, [ X + ROW_X, Y + ROW_PITCH, 221, 23 ] );
	assert.deepEqual( box.said.slice( 0, 4 ), [ "T22", "T23", "T24", "1 min" ] );
	assert.deepEqual( box.said.slice( 4, 8 ), [ "Member2", "4", "Member3", "6" ] );
	assert.deepEqual( box.calls.authoredText.slice( 4, 8 ).map( t => t.node.id ), [ 11, 12, 11, 12 ] );
	// The last candidate has left the guild.
	assert.deepEqual( box.said.slice( -2 ), [ "", "16" ] );
	assert.equal( box.control( "guild-election-remaining" ).label, "1 min" );
	assert.deepEqual( box.calls.nativePage[0].exclude, [ 11, 12, 14, 22, 23, 24 ] );
	assert.deepEqual( box.frame.quads[0], {
		value: "UIIT_CTL_MRELEASE_PROGRESSWINDOW",
		rect: [ X + 10, Y + 12, 379, 14 ]
	} );
});

test("the vote's OK waits for a ticked candidate", () => {
	assert.deepEqual( election( {} ).answers, { [YES]: true, [NO]: false } );
	assert.deepEqual( election( { option: 0 } ).answers, { [YES]: false, [NO]: false } );
	assert.equal( election( {} ).calls.image, undefined );
	const box = election( { option: 3, offset: 2 } );
	assert.deepEqual( box.answers, { [YES]: false, [NO]: false } );
	assert.deepEqual( choices( box, "guild-election-pick:" ).map( c => c.selected ).indexOf( true ), 1 );
	assert.deepEqual( box.calls.image.map( i => i.r ), [
		[ X + ROW_X + TICK[0], Y + ROW_PITCH + TICK[1], 16, 16 ]
	] );
	assert.equal( election( { remainingMs: -5 } ).control( "guild-election-remaining" ).label, "0 min" );
});

test("the transfer list ticks the chosen member and waits for one of the list", () => {
	const box = transfer( { chosen: 51 } ), members = choices( box, "guild-transfer-member:" );
	assert.deepEqual(
		members.map( c => c.id ),
		[ 0, 1, 2, 3, 4, 5, 6 ].map( i => "guild-transfer-member:" + (50 + i) )
	);
	assert.deepEqual( members.map( c => c.selected ), [ false, true, false, false, false, false, false ] );
	assert.deepEqual( members[1].rect, [ X + ROW_X, Y + ROW_PITCH, 196, 23 ] );
	assert.equal( members[1].label, "Member1" );
	assert.deepEqual( box.said, people( SHOWN ).map( m => m.name ) );
	assert.deepEqual( box.answers, { [YES]: false, [NO]: false } );
	assert.equal( box.frame.quads[0].value, "UIIT_STT_MLEAVE_WINDOWS" );
	assert.deepEqual( box.calls.nativePage[0].exclude, [ 11, 12 ] );
	for ( const chosen of [ undefined, 5 ] ) {
		assert.deepEqual( transfer( { chosen } ).answers, { [YES]: true, [NO]: false } );
	}
});

test("each list's scroll bar stands beside it and rests while every row fits", () => {
	const thumb = ( box, list ) => box.control( list + "-thumb" );
	for (
		const [draw, list, x] of /** @type {const} */ ([
			[ election, "guild-election", 239 ],
			[ transfer, "guild-transfer", 214 ]
		])
	) {
		const at = offset => thumb( draw( { offset } ), list ).rect;
		assert.equal( at( 0 )[0], X + x );
		assert.ok( at( 1 )[1] > at( 0 )[1] );
		assert.ok( at( 2 )[1] > at( 1 )[1] );
		assert.equal( thumb( draw( {} ), list ).disabled, false );
		// The upper arrow ends where the thumb's track begins.
		const [, top, , height] = draw( {} ).control( list + "-up" ).rect;
		assert.equal( top + height, Y + 80 );
	}
	const seven = people( SHOWN ), eight = people( SHOWN + 1 );
	assert.equal( thumb( transfer( { members: seven } ), "guild-transfer" ).disabled, true );
	assert.equal( thumb( transfer( { members: eight } ), "guild-transfer" ).disabled, false );
});

test("only the rows on show are read, however large the guild", () => {
	const reads = { name: 0, ballots: 0 };
	const counted = people( 50 ).map( ( { id, name } ) => ({
		id,
		get name() {
			reads.name++;
			return name;
		},
		get ballots() {
			reads.ballots++;
			return 1;
		}
	}) );
	election( { candidates: counted, members: counted, offset: 20 } );
	assert.deepEqual( reads, { name: SHOWN, ballots: SHOWN } );
	transfer( { members: counted, offset: 20 } );
	assert.deepEqual( reads, { name: 2 * SHOWN, ballots: SHOWN } );
});

const LEVEL_PAGE = layout( ...[ 2, 3, 5, 6, 7, 8, 9, 10 ].map( id => node( id, { rect: [ 20, id * 10, 150, 14 ] } ) ) );
const levelUp = ( level, name = "Lanterns" ) => {
	const { calls } = opened( drawGuildLevelUp, { root: ROOT, page: LEVEL_PAGE, name, level } );
	return { calls, line: id => calls.authoredText.find( t => t.node.id === id ) };
};

test("the level-up window names the next level's price", () => {
	const { calls, line } = levelUp( 1 );
	assert.deepEqual( [ 5, 6, 7, 8, 9, 10 ].map( id => line( id ).value ), [
		"Lanterns",
		"Lv 1",
		"To level 2",
		"UIIT_STT_NEED_GP :  5400 GP",
		"UIIT_STT_CIRCULATION_NEEDMONEY :  3000000 UIIT_STT_GOLD",
		"Raise Lanterns to 2?"
	] );
	assert.deepEqual( calls.authoredLabeledButton.map( b => [ b.node.id, b.id ] ), [ [ 2, YES ], [ 3, NO ] ] );
	assert.deepEqual( calls.nativePage[0].exclude, [ 2, 3, 4, 5, 6, 7, 8, 9, 10, 49 ] );
	// Only the price and the question may run to the frame's inner edge.
	assert.deepEqual( [ 7, 8, 9, 10 ].map( id => line( id ).node.rect[2] ), [ 150, 322, 322, 322 ] );
});

test("a guild at the last level is told so and shown no gold", () => {
	const { line } = levelUp( 5 );
	assert.equal( line( 7 ).value, "To level 5" );
	assert.equal( line( 8 ).value, "UIIT_MSG_ERROR_GUILD_LEVEL_UP_FULL" );
	assert.equal( line( 9 ).value, "" );
	assert.equal( line( 10 ).value, "Raise Lanterns to 5?" );
});

test("the guild's mark and level stand around its centred name, however long", () => {
	const center = 200,
		places = name => {
			const { calls, line } = levelUp( 1, name );
			return [ calls.image[0].r[0] - X, line( 6 ).node.rect[0] ];
		};
	const half = 8 * LETTER_WIDTH / 2, widest = 90;
	assert.deepEqual( places( "Lanterns" ), [ center - half - 18, center + half + 20 ] );
	assert.deepEqual( places( "L".repeat( 60 ) ), [ center - widest - 18, center + widest + 20 ] );
});

test("each question has its own words", () => {
	const words = ( kind, value = 0, text ) => guildManagerQuestion( copy, { kind, value, text } );
	assert.deepEqual( words( "dissolve" ), [ "UIIT_MSG_GUILD_BREAK_CONFIRM", "UIIT_MSG_GUILD_BREAK_ANOTHER_EXPLAIN" ] );
	assert.deepEqual( words( "secede" ), [ "UIIT_MSG_GUILD_SECESSION_CONFIRM", "" ] );
	assert.deepEqual( words( "release" ), [ "UIIT_MSG_MRELEASE_CONFIRM", "" ] );
	assert.deepEqual( words( "compensation", 700 ), [ "Take 700 gold?", "UIIT_CTL_GUILDWAR_COMPENSATION_02" ] );
	assert.deepEqual( words( "create-name", 0, "Lanterns" ), [ "Call it Lanterns?", "" ] );
	assert.deepEqual( words( "create-cost", 0, "Lanterns" ), [
		"Found Lanterns?",
		"UIIT_MSG_GUILD_QUESTION_CREATE_CONFIRM"
	] );
});

/*
================
asked

One question's lines from the box's top edge, its height and its buttons from
its corner.
================
*/
function asked( first, second ) {
	const { calls, frame } = opened( drawGuildQuestion, [ first, second ] );
	const [[box, caption]] = calls.messageChrome, [left, top] = box.frame;
	return {
		caption,
		height: box.frame[3],
		lines: frame.quads.map( q => [ q.value, q.rect[1] - top ] ),
		buttons: calls.button.map( b => [ b.id, b.value, b.x - left, b.y - top ] )
	};
}

test("a short question keeps the client's box", () => {
	assert.deepEqual( asked( "Leave?", "For good." ), {
		caption: "UIIT_STT_CONFIRM_BOX",
		height: 148,
		lines: [ [ "Leave?", 52 ], [ "For good.", 70 ] ],
		buttons: [ [ YES, "UIIT_CTL_YES", 72, 99 ], [ NO, "UIIT_CTL_NO", 152, 99 ] ]
	} );
});

test("a long question grows the box and moves the second text and the buttons down", () => {
	const word = "a".repeat( 40 ), long = [ word, word, word ].join( " " );
	const one = asked( [ word, word ].join( " " ), "" ), three = asked( long, "For good." );
	// Two lines still fit the box; three and a second text do not.
	assert.equal( one.height, 148 );
	assert.deepEqual( three.lines, [ [ word, 52 ], [ word, 66 ], [ word, 80 ], [ "For good.", 98 ] ] );
	assert.ok( three.height > 148 );
	assert.equal( three.buttons[0][3], 99 + three.height - 148 );
	// The second text wraps too and stops after two lines.
	assert.deepEqual( asked( "Leave?", long ).lines.map( line => line[1] ), [ 52, 70, 84 ] );
});
