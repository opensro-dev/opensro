/*
===========================================================================

invitation-box.test.mjs - what another player asks, drawn

The boxes run with painters that only note what they are asked to draw. Each
kind of proposal has its own words, answers and size; only a party's names
its terms. A friend request asks in the guild box's places.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import "../helpers/native-source-loader.mjs";
import { painted } from "../helpers/noted-paint.mjs";
const { drawFriendRequest, drawInvitation, invitationOpens } = await import(
	"../../src/engine/runtime/ui/hud/invitation-box.ts"
);

const EXCHANGE = 1, PARTY = 2, PARTY_JOIN = 3, GUILD = 5, UNION = 6, GUILD_WAR = 10;
// Names a careless text replacement would read as a pattern.
const NAME = "Ann $& %s", GUILD_NAME = "Red $&";
const WORDS = {
	UIIT_STT_PARTY_SOMEUSER: "[%s] has",
	UIIT_MSG_GUILD_JOIN_REQUEST: "[%s] invited you",
	UIIT_MSG_GUILD_QUESTION_JOIN: "Join [%s]?",
	UIIT_MSG_QUESTION_GUILD_RESPECT_ALLY_JOIN: "Leader of [%s] asks"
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
	assert.deepEqual( places( opened( drawFriendRequest, NAME ) ), authored );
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

test("a friend request names the player and asks Yes or No", () => {
	const { lines, answers, box } = opened( drawFriendRequest, NAME );
	assert.deepEqual( lines, [ `'${NAME}' UIIT_MSG_FRIEND_REQUEST_01`, "UIIT_MSG_FRIEND_REQUEST_02" ] );
	assert.deepEqual( answers, { "friend-accept": "UIIT_CTL_YES", "friend-refuse": "UIIT_CTL_NO" } );
	assert.deepEqual( box, invited( GUILD ).box );
});
