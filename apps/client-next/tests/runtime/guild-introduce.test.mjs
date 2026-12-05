/*
===========================================================================

guild-introduce.test.mjs - About Guild text and the GP usage history

The port-only 0x7FD8 edit, its 0x3FD8 answer and 0x3FD9 update, and
the 0x7501 / 0xB501 GP history read (v1.696, #3917): the social lane's
folds, the request bodies, and the one formatted history line.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const social = await import( "../../src/engine/foundation/gameplay/social.ts" );
const introduce = await import( "../../src/engine/foundation/gameplay/guild-introduce.ts" );
const { resolveNativeNotice } = await import( "../../src/engine/foundation/gameplay/native-notice.ts" );

/**
 * @param {import("../../src/engine/foundation/gameplay/social.ts").SocialState} state
 * @param {{ opcode: number, payload: Uint8Array }} frame
 */
const socialPacketOf = ( state, frame ) => defined( social.socialPacket( state, frame ), "social frame" );

const master = {
	id: 1,
	name: "Echo",
	grade: 0,
	level: 1,
	donated: 0,
	permissions: -1,
	grant: "",
	model: 1907,
	role: 0,
	offline: 0
};
/** @type {import("../../src/engine/foundation/gameplay/social.ts").SocialState} */
const guildState = {
	...social.emptySocial( "Echo" ),
	guild: { id: 7, name: "Alpha", level: 2, gp: 0, subject: "", contents: "", members: [ master ] }
};

/**
 * @param {string} text
 */
function sized( text ) {
	const bytes = new TextEncoder().encode( text );
	return Uint8Array.of( bytes.length & 255, bytes.length >>> 8, ...bytes );
}

test("the About update writes the standing text and an empty one clears it", () => {
	const written = socialPacketOf( guildState, { opcode: 0x3fd9, payload: sized( "Hold the west gate" ) } );
	assert.equal( written.guild?.introduce, "Hold the west gate" );
	const cleared = socialPacketOf( written, { opcode: 0x3fd9, payload: sized( "" ) } );
	assert.equal( cleared.guild?.introduce, "" );
	// No guild block yet: the frame names no text and changes nothing.
	const guildless = socialPacketOf( social.emptySocial( "Echo" ), { opcode: 0x3fd9, payload: sized( "Hi" ) } );
	assert.equal( guildless.guild, null );
});

test("the edit answer banners the change and routes refusals to the guild sink", () => {
	const accepted = socialPacketOf( guildState, { opcode: 0x3fd8, payload: Uint8Array.of( 1 ) } );
	assert.equal( accepted.notice?.key, "UIIT_MSG_GUILD_INTRODUCE_CHANGE" );
	assert.equal( accepted.notice?.bannerOnly, true );
	// The server's permission refusal byte (guild GuildErrPermissionDenied).
	const refused = socialPacketOf( guildState, { opcode: 0x3fd8, payload: Uint8Array.of( 2, 0x1e ) } );
	const resolution = resolveNativeNotice( 0x10, 0x1e, {} );
	assert.equal( refused.notice?.key, resolution.kind === "notice" ? resolution.notice.key : undefined );
});

test("the history answer folds its rows newest first and counts its answers", () => {
	const entry = ( at, name, amount, category ) => {
		const nameBytes = new TextEncoder().encode( name );
		return [
			at & 255,
			at >>> 8 & 255,
			at >>> 16 & 255,
			at >>> 24 & 255,
			nameBytes.length & 255,
			nameBytes.length >>> 8,
			...nameBytes,
			amount & 255,
			amount >>> 8 & 255,
			amount >>> 16 & 255,
			amount >>> 24 & 255,
			category
		];
	};
	const payload = Uint8Array.of(
		1,
		2,
		...entry( 1700000000, "Echo", 5400, 5 ),
		...entry( 1690000000, "Faye", 90, 1 )
	);
	const state = socialPacketOf( guildState, { opcode: 0xb501, payload } );
	assert.deepEqual( state.gpHistory, [
		{ at: 1700000000, name: "Echo", amount: 5400, category: 5 },
		{ at: 1690000000, name: "Faye", amount: 90, category: 1 }
	] );
	assert.equal( state.gpHistorySeq, 1 );
	const refused = socialPacketOf( guildState, { opcode: 0xb501, payload: Uint8Array.of( 2, 0x1e ) } );
	assert.equal( refused.gpHistory, undefined );
	const resolution = resolveNativeNotice( 0x10, 0x1e, {} );
	assert.equal( refused.notice?.key, resolution.kind === "notice" ? resolution.notice.key : undefined );
});

test("the requests carry the port's bodies and the editor's limits", () => {
	const edit = social.socialRequest( guildState, { kind: "guild-introduce", text: "Hold the west gate" } );
	assert.equal( edit.opcode, 0x7fd8 );
	assert.deepEqual( [ ...edit.payload ], [ ...sized( "Hold the west gate" ) ] );
	// An empty About clears, so it is a legal body of length zero.
	const clear = social.socialRequest( guildState, { kind: "guild-introduce", text: "" } );
	assert.deepEqual( [ ...clear.payload ], [ 0, 0 ] );
	assert.throws( () => social.socialRequest( guildState, { kind: "guild-introduce", text: "x".repeat( 121 ) } ) );
	assert.throws( () => social.socialRequest( guildState, { kind: "guild-introduce", text: "a\0b" } ) );
	const read = social.socialRequest( guildState, { kind: "guild-gp-history", gid: 0x30d40 } );
	assert.equal( read.opcode, 0x7501 );
	assert.deepEqual( [ ...read.payload ], [ 0x40, 0x0d, 0x03, 0 ] );
});

test("characters count as runes and one spend formats its line", () => {
	assert.equal( introduce.introduceCharCount( "abc" ), 3 );
	assert.equal( introduce.introduceCharCount( "𐍈𐍈" ), 2 );
	const copy = ( key ) => ({
		UIIT_MSG_GUILD_GP_HISTORY: "[%s] has spent [%d] GP for [%s]. (%d/%d/%d %d:%d)",
		UIIT_STT_FORTRESS_GP_HISTORY_GROWTH: "Guild Growth"
	}[key] ?? key);
	const line = introduce.gpHistoryLine( { at: 1700000000, name: "Echo", amount: 5400, category: 5 }, copy );
	const when = new Date( 1700000000 * 1000 );
	assert.equal(
		line,
		`[Echo] has spent [5400] GP for [Guild Growth]. (${when.getFullYear()}/${
			when.getMonth() + 1
		}/${when.getDate()} ${when.getHours()}:${when.getMinutes()})`
	);
	// A byte outside the recorded set names the misc. category.
	const misc = introduce.gpHistoryLine( { at: 1700000000, name: "Echo", amount: 1, category: 99 }, copy );
	assert.ok( misc.includes( "UIIT_STT_FORTRESS_GP_HISTORY_ETC" ) );
});
