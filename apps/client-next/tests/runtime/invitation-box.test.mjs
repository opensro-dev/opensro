/*
===========================================================================

invitation-box.test.mjs - what another player asks, drawn

The boxes run with painters that only note what they are asked to draw. Each
kind of proposal has its own words, answers and size; only a party's names
its terms. The two friend boxes draw the names in gold.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { LETTER_WIDTH, painted } from "../helpers/noted-paint.mjs";
const { drawFriendAccepted, drawFriendRequest, drawInvitation, invitationOpens } = await import(
	"../../src/engine/runtime/ui/hud/invitation-box.ts"
);

const EXCHANGE = 1, PARTY = 2, PARTY_JOIN = 3, GUILD = 5, UNION = 6, GUILD_WAR = 10;
// Names a careless text replacement would read as a pattern.
const NAME = "Ann $& %s", GUILD_NAME = "Red $&";
const WHITE = "white", GOLD = [ 239 / 255, 218 / 255, 164 / 255, 1 ];
const WORDS = {
	UIIT_STT_PARTY_SOMEUSER: "[%s] has",
	UIIT_MSG_GUILD_JOIN_REQUEST: "[%s] invited you",
	UIIT_MSG_GUILD_QUESTION_JOIN: "Join [%s]?",
	UIIT_MSG_QUESTION_GUILD_RESPECT_ALLY_JOIN: "Leader of [%s] asks",
	UIIT_MSG_FRIEND_REQUEST_01: "wants to be friends",
	UIIT_MSG_YOUNME: "[%s]and [%s]'s"
};

/*
================
opened

Draws one box. Returns its caption, its lines in their order, its answers'
captions by control id, and the noted calls.
================
*/
function opened( draw, view ) {
	const { calls, frame, control } = painted( ( at, paint ) => {
		at.copy = key => WORDS[key] ?? key;
		at.white = WHITE;
		at.text.quads = ( value, rect, _, color, style ) => [ { value, rect, color, style } ];
		draw( at, paint, view );
	} );
	const [[box, caption]] = calls.messageChrome;
	const answers = Object.fromEntries( calls.button.map( b => [ b.id, b.value ] ) );
	return {
		calls,
		frame,
		control,
		caption,
		box: box.frame,
		drag: box.drag,
		lines: frame.quads.map( q => q.value ),
		answers
	};
}
const invited = ( type, more = {}, /** @type {number[] | null} */ position = null ) =>
	opened( drawInvitation, { invite: { type, gid: 7, ...more }, name: NAME, guildName: GUILD_NAME, position } );

test("a party's invitation names the player and both terms", () => {
	const terms = options => invited( PARTY, { options } ).lines.slice( 2 );
	const { caption, lines, answers, calls } = invited( PARTY_JOIN );
	assert.equal( caption, "UIIT_STT_CONFIRM_BOX" );
	assert.deepEqual( lines.slice( 0, 2 ), [ `[${NAME}] has`, "UIIT_STT_PARTY_PROPOSAL_ASK" ] );
	assert.deepEqual( answers, { "invite-accept": "UIIT_STT_ACCEPT", "invite-refuse": "UIIT_STT_REFUSE" } );
	assert.equal( calls.image.length, 2, "one black box for each term" );
	assert.deepEqual( lines.slice( 2 ), [ "UIIT_STT_PARTY_EXP_SELF", "UIIT_STT_PARTY_ITEM_SELF" ] );
	assert.deepEqual( terms( 1 ), [ "UIIT_STT_PARTY_EXP_SHARE", "UIIT_STT_PARTY_ITEM_SELF" ] );
	assert.deepEqual( terms( 2 ), [ "UIIT_STT_PARTY_EXP_SELF", "UIIT_STT_PARTY_ITEM_SHARE" ] );
});

test("a trade, a guild and a union each ask in their own words", () => {
	const trade = invited( EXCHANGE ), guild = invited( GUILD ), union = invited( UNION );
	assert.equal( trade.caption, "UIIT_STT_CONFIRM_BOX" );
	assert.deepEqual( trade.lines, [ `[${NAME}] has`, "UIIT_MSG_DEAL_ASK" ] );
	assert.deepEqual( trade.answers, { "invite-accept": "UIIT_STT_ACCEPT", "invite-refuse": "UIIT_STT_REFUSE" } );
	assert.equal( guild.caption, "UIIT_STT_AGREEMENT_BOX" );
	assert.deepEqual( guild.lines, [ `[${NAME}] invited you`, `Join [${GUILD_NAME}]?` ] );
	assert.deepEqual( guild.answers, { "invite-accept": "UIIT_CTL_YES", "invite-refuse": "UIIT_CTL_NO" } );
	assert.equal( union.caption, "UIIT_STT_GUILD_RESPECT_ALLY_JOIN" );
	assert.deepEqual( union.lines, [ `Leader of [${GUILD_NAME}] asks` ], "the union asks on one line" );
	assert.deepEqual( union.answers, guild.answers );
});

test("lines and answers stand where the message box authors them", () => {
	const places = ( { box: [x, y], calls, frame } ) =>
		[
			...frame.quads.slice( 0, 2 ).map( q => q.rect ),
			...calls.button.map( b => [ b.x, b.y, b.width, b.clientTop ] )
		]
			.map( ( [left, top, ...size] ) => [ left - x, top - y, ...size ] );
	const authored = [ [ 0, 52, 300, 12 ], [ 6, 70, 300, 12 ], [ 72, 99, 76, 6 ], [ 152, 99, 76, 6 ] ];
	assert.deepEqual( places( invited( GUILD ) ), authored );
	assert.deepEqual( places( invited( PARTY ) ), [
		[ 16, 48, 300, 12 ],
		[ 16, 64, 300, 12 ],
		[ 72, 139, 76, 6 ],
		[ 152, 139, 76, 6 ]
	], "a party's box makes room for its terms" );
});

test("the box stands where the player dragged it, and its answers with it", () => {
	const middle = invited( GUILD ), moved = invited( GUILD, {}, [ 30, 40 ] );
	assert.deepEqual( moved.box.slice( 0, 2 ), [ 30, 40 ] );
	const [dx, dy] = [ middle.box[0] - 30, middle.box[1] - 40 ];
	for ( const [index, answer] of moved.calls.button.entries() ) {
		const before = middle.calls.button[index];
		assert.deepEqual( [ before.x - answer.x, before.y - answer.y ], [ dx, dy ], answer.id );
	}
	assert.deepEqual( moved.control( "invite-drag" ).rect, moved.drag );
	assert.equal( moved.control( "invite-drag" ).draggable, true );
	assert.equal( moved.control( "invite-drag" ).label, "UIIT_STT_AGREEMENT_BOX" );
});

test("a guild's proposal waits for the inviter's guild; a guild war has its own window", () => {
	const opens = ( type, guild ) => invitationOpens( { type, gid: 7 }, guild );
	for ( const type of [ GUILD, UNION ] ) {
		assert.equal( opens( type, "" ), false );
		assert.equal( opens( type, GUILD_NAME ), true );
	}
	for ( const type of [ EXCHANGE, PARTY, PARTY_JOIN ] ) assert.equal( opens( type, "" ), true );
	assert.equal( opens( GUILD_WAR, GUILD_NAME ), false );
});

test("a friend request stands the gold name and the sentence side by side", () => {
	const { caption, lines, frame, box: [x, y, ...size], answers, calls } = opened( drawFriendRequest, NAME );
	const quoted = `'${NAME}'`, sentence = "wants to be friends", gap = 3, room = 343;
	assert.equal( caption, "UIIT_STT_AGREEMENT_BOX" );
	assert.deepEqual( size, [ 360, 151 ] );
	assert.deepEqual( lines, [ quoted, sentence, "UIIT_MSG_FRIEND_REQUEST_02" ] );
	const [name, request, question] = frame.quads, nameWidth = quoted.length * LETTER_WIDTH;
	const left = 8 + Math.trunc( (room - nameWidth - gap - sentence.length * LETTER_WIDTH) / 2 );
	assert.deepEqual( [ name.rect[0] - x, name.rect[1] - y ], [ left, 49 ] );
	assert.deepEqual( [ request.rect[0] - x, request.rect[1] - y ], [ left + nameWidth + gap, 49 ] );
	assert.deepEqual( [ name.color, request.color, question.color ], [ GOLD, WHITE, WHITE ] );
	assert.deepEqual( [ name.style.hAlign, request.style.hAlign, question.style.hAlign ], [ 0, 0, 1 ] );
	assert.deepEqual( [ question.rect[0] - x, question.rect[1] - y, question.rect[2] ], [ 25, 78, 308 ] );
	assert.deepEqual( answers, { "friend-accept": "UIIT_STT_ACCEPT", "friend-refuse": "UIIT_STT_REFUSE" } );
	assert.deepEqual( calls.button.map( b => [ b.x - x, b.y - y ] ), [ [ 98, 114 ], [ 186, 114 ] ] );
});

test("an accepted request names both friends in gold over one answer", () => {
	const { caption, frame, box: [x, y, ...size], answers, calls } = opened( drawFriendAccepted, {
		friend: NAME,
		local: "Me"
	} );
	const [names, message] = frame.quads;
	assert.equal( caption, "UIIT_STT_CONFIRM_BOX" );
	assert.deepEqual( size, [ 360, 151 ] );
	assert.deepEqual( [ names.value, names.color, message.value, message.color ], [
		`[${NAME}]and [Me]'s`,
		GOLD,
		"UIIT_MSG_FRIEND_CONCLUSION",
		WHITE
	] );
	assert.deepEqual( [ names, message ].map( q => [ q.rect[0] - x, q.rect[1] - y, q.rect[2], q.style.hAlign ] ), [
		[ 8, 49, 343, 1 ],
		[ 25, 78, 308, 1 ]
	] );
	assert.deepEqual( answers, { "friend-conclusion-confirm": "UIIT_CTL_YES" } );
	assert.deepEqual( calls.button.map( b => [ b.x - x, b.y - y ] ), [ [ 141, 114 ] ] );
});
