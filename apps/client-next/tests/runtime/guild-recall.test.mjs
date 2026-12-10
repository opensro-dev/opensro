/*
===========================================================================

guild-recall.test.mjs - the Guild Recall Scroll's member ask and answer

0x77C0 opens the member's Agreement window (5495A0) holding two dwords;
Accept or Decline echoes them in 0x7178 (549140 / 549190); 0xB178 closes
the window, and result 2 prints the category-1 refusal (766C80).

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { socialPacket, emptySocial } = await import( "../../src/engine/foundation/gameplay/social.ts" );
const {
	GUILD_RECALL_PROMPT_MS,
	guildRecallAnswerRequest,
	guildRecallRequestedNotice,
	isGuildRecallScroll
} = await import( "../../src/engine/foundation/gameplay/guild-recall.ts" );
const { recallPromptView } = await import( "../../src/engine/foundation/ui/recall-prompt.ts" );

// The server's ErrCodeGuildRecallRefused, UIIT_MSG_GUILD_RECALL_ERROR (01:C1).
const RECALL_ERROR = 0xc1;
const NOW = 5000;

const u32 = n => {
	const b = Buffer.alloc( 4 );
	b.writeUInt32LE( n );
	return [ ...b ];
};
const packet = ( state, opcode, bytes ) =>
	defined( socialPacket( state, { opcode, payload: Uint8Array.from( bytes ) }, { now: NOW } ), "social frame" );
const asked = () => packet( emptySocial( "Echo" ), 0x77c0, [ ...u32( 7 ), ...u32( 0x1234 ), ...u32( 60 ) ] );

test("the summon opens the window with its two dwords and a 180 s deadline", () => {
	assert.deepEqual( asked().guildRecallPrompt, { echoA: 7, echoB: 0x1234, expiresAt: NOW + GUILD_RECALL_PROMPT_MS } );
	assert.equal( GUILD_RECALL_PROMPT_MS, 180000 );
});

test("accept and decline echo the dwords with the answer byte", () => {
	const prompt = defined( asked().guildRecallPrompt, "prompt" );
	assert.deepEqual( guildRecallAnswerRequest( prompt, true ), {
		opcode: 0x7178,
		payload: Uint8Array.from( [ ...u32( 7 ), ...u32( 0x1234 ), 1 ] )
	} );
	assert.deepEqual( guildRecallAnswerRequest( prompt, false )?.payload[8], 0 );
});

test("an accept with a zero dword is not sent; a decline still is", () => {
	const prompt = { echoA: 0, echoB: 9, expiresAt: 0 };
	assert.equal( guildRecallAnswerRequest( prompt, true ), null );
	assert.equal( guildRecallAnswerRequest( prompt, false )?.opcode, 0x7178 );
});

test("a refused answer prints the recall error and closes the window", () => {
	const after = packet( asked(), 0xb178, [ 2, RECALL_ERROR ] );
	assert.equal( after.guildRecallPrompt, undefined );
	assert.equal( after.notice?.key, "UIIT_MSG_GUILD_RECALL_ERROR" );
});

test("an accepted or lapsed answer closes the window silently", () => {
	for ( const result of [ 1, 0 ] ) {
		const after = packet( asked(), 0xb178, [ result ] );
		assert.equal( after.guildRecallPrompt, undefined );
		assert.equal( after.notice, undefined );
	}
});

test("the window draws as the Agreement box with the question's two lines", () => {
	const copy = key =>
		({
			UIIT_STT_AGREEMENT_BOX: "Agreement window",
			UIIT_MSG_GUILD_RECALL_ANSWER: "Guild master has recalled guild members.\nAgree to recall?"
		})[key] ?? key;
	assert.deepEqual( recallPromptView( asked(), copy ), {
		id: "guild-recall",
		title: "Agreement window",
		question: [ "Guild master has recalled guild members.", "Agree to recall?" ]
	} );
	assert.equal( recallPromptView( emptySocial( "Echo" ), copy ), null );
});

test("the scroll's type word is 3/3/12/3 and its use raises the requested box", () => {
	const word = 3 << 11 | 12 << 7 | 3 << 5 | 3 << 2;
	assert.equal( isGuildRecallScroll( word ), true );
	assert.equal( isGuildRecallScroll( word | 2 ), false, "a non-item word" );
	assert.equal( isGuildRecallScroll( 2 << 11 | 12 << 7 | 3 << 5 | 3 << 2 ), false, "another 3/3/12 kind" );
	assert.deepEqual( guildRecallRequestedNotice().dialog, {
		title: "UIIT_STT_CONFIRM_BOX",
		lines: [ "UIIT_MSG_GUILD_RECALL_CONFIRM" ]
	} );
});
