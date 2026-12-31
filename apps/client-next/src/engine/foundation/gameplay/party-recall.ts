/*
===========================================================================

party-recall.ts - the Forgotten World attendants' recall conversation

The two attendant NPCs inside Forgotten World layers carry the later
client's services: NPC_FWORLD_RECALL_PARTY opens a party roster and
recalls one member into the leader's layer, NPC_INS_EXIT_TELEPORT sends
the player back to their entry point (forgotten-world-party-recall-exit-
v1188.md claims 2-4). The Cave of Discipline's exit,
NPC_SIEGE_DUNGEON_TELEPORT, asks the same way (#7187). This module owns the wire: the four C->S requests
(0x7519 roster, 0x751B pick, 0x751C answer, 0x751D exit), the native
refusal-code router and the roster's status labels.

The pick is 0x751B, not the native 0x751A: the v1.150 client owns 0x751A
for the party join invite (social/party/wire.go), and this client must
not shadow it. Its answer is 0xB51B for the same reason. Everything else
is native.

The refusal codes come from the v1.696 client's item-use error router
(the finding's addendum): the GOD 0x1C3x lines, the full-layer line and
the busy line. A code outside that table prints nothing, matching the
router's empty branch.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";

// The attendants' wire.
export const RECALL_ROSTER_REQUEST_OPCODE = 0x7519;
export const RECALL_PICK_REQUEST_OPCODE = 0x751b; // port-only: native picks on 0x751a
export const RECALL_ANSWER_REQUEST_OPCODE = 0x751c;
export const ATTENDANT_EXIT_REQUEST_OPCODE = 0x751d;

// The codenames whose talk windows carry these rows (finding claim 4), and
// the Cave of Discipline's own exit.
export const FW_RECALL_PARTY_CODENAME = "NPC_FWORLD_RECALL_PARTY";
export const FW_INSTANCE_EXIT_CODENAME = "NPC_INS_EXIT_TELEPORT";
export const SIEGE_DUNGEON_EXIT_CODENAME = "NPC_SIEGE_DUNGEON_TELEPORT";
// What the cave's exit says over its row. The build stages the text without
// the talk row the later client has beside it: a talk service would open the
// NPC's conversation in place of the menu, and the exit row with it.
const SIEGE_DUNGEON_EXIT_GREETING = "SN_NPC_SIEGE_DUNGEON_TELEPORT_BS";

/*
================
isInstanceExitCodename

Whether a catalogue codename names an NPC that sends the player out.
================
*/
function isInstanceExitCodename( codename: string | undefined ): boolean {
	return codename === FW_INSTANCE_EXIT_CODENAME || codename === SIEGE_DUNGEON_EXIT_CODENAME;
}

/*
================
isAttendantCodename

Whether a catalogue codename names an attendant or an exit. Their
services are later-client select-answer options with no v1.150
capability-word bit, so their selection grants project to word 0; the
later client opens their talk window from the option set, so the port
decides the same question by codename.
================
*/
export function isAttendantCodename( codename: string | undefined ): boolean {
	return codename === FW_RECALL_PARTY_CODENAME || isInstanceExitCodename( codename );
}

// The roster's native status bytes.
export const RECALL_IN_LAYER = 1;
export const RECALL_POSSIBLE = 2;
export const RECALL_IMPOSSIBLE = 3;
// The row renderer's status colours (6087A0), ARGB words.
const RECALL_ARGB_IN_LAYER = 0xff80da11;
const RECALL_ARGB_POSSIBLE = 0xff02da11;
const RECALL_ARGB_IMPOSSIBLE = 0xffd40000;
const ARGB_CHANNEL_MAX = 255;
const ARGB_ALPHA_SHIFT = 24;
const ARGB_RED_SHIFT = 16;
const ARGB_GREEN_SHIFT = 8;
const ARGB_BLUE_SHIFT = 0;

// The member's answer box lives 20 seconds (finding claim 3.4).
export const RECALL_PROMPT_MS = 20_000;

/*
================
u32Frame

One four-byte request body: the u32 the native senders write.
================
*/
function u32Frame( opcode: number, gid: number ): WireFrame {
	if ( !Number.isInteger( gid ) || gid < 0 || gid > 0xffffffff ) {
		throw Error( "Invalid Forgotten World reference" );
	}
	const payload = new Uint8Array( 4 );
	new DataView( payload.buffer ).setUint32( 0, gid, true );
	return { opcode, payload };
}

/*
================
attendantExitRequest

0x751D {u32 npcGid}: the talk window's Exit row.
================
*/
export function attendantExitRequest( gid: number ): WireFrame {
	return u32Frame( ATTENDANT_EXIT_REQUEST_OPCODE, gid );
}

/*
================
recallRosterRequest

0x7519 {u32 npcGid}: the talk window's Summon party row.
================
*/
export function recallRosterRequest( gid: number ): WireFrame {
	return u32Frame( RECALL_ROSTER_REQUEST_OPCODE, gid );
}

/*
================
recallPickRequest

0x751B {u32 memberGid}: the leader's row click.
================
*/
export function recallPickRequest( gid: number ): WireFrame {
	return u32Frame( RECALL_PICK_REQUEST_OPCODE, gid );
}

/*
================
recallAnswerRequest

0x751C {u32 serial, u32 ownGid, u8 accept}: the member's box answer. The
serial is the prompt's first word, the ShardManager's request number,
echoed back so the server can match the answer to its pending recall.
================
*/
export function recallAnswerRequest( serial: number, ownGid: number, accept: boolean ): WireFrame {
	if (
		!Number.isInteger( serial ) || serial < 1 || serial > 0xffffffff ||
		!Number.isInteger( ownGid ) || ownGid < 1 || ownGid > 0xffffffff
	) throw Error( "Invalid party recall reference" );
	const payload = new Uint8Array( 9 ), v = new DataView( payload.buffer );
	v.setUint32( 0, serial, true );
	v.setUint32( 4, ownGid, true );
	payload[8] = accept ? 1 : 0;
	return { opcode: RECALL_ANSWER_REQUEST_OPCODE, payload };
}

/*
================
godRecallRefusalKey

The UIIT line one refusal code prints, or null when the later client's
router routes it nowhere (finding claim 3, addendum). The shared 0x1C25,
0x1C36 and 0x1C39 codes take the GOD wording here, not the party summon
window's.
================
*/
export function godRecallRefusalKey( code: number ): string | null {
	switch ( code ) {
		case 0x1c32:
			return "UIIT_MGS_ERR_GOD_LIMIT_TIME";
		case 0x1c33:
			return "UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_PARTY";
		case 0x1c34:
			return "UIIT_MSG_PARTYMATCH_RECORD_ERROR_PARTYLEADER";
		case 0x1c35:
			return "UIIT_MGS_ERR_GOD_INS_WORLD";
		case 0x1c36:
			return "UIIT_MGS_ERR_GOD_DEADSTATE";
		case 0x1c37:
			return "UIIT_MGS_ERR_GOD_TELEPORT_HOLE_NOT_TOWN";
		case 0x1c38:
			return "UIIT_MGS_ERR_GOD_BATTLE_STATE";
		case 0x1c39:
			return "UIIT_MGS_ERR_GOD_GUILD";
		case 0x1c25:
			return "UIIT_MSG_INTERACTION_FAIL_OUT_OF_REQUIRED_NUMBER_FOR_TELEPORT";
		case 0x1c10:
			return "UIIT_MSG_INTERACTION_FAIL_CANT_USE_TELEPORT_WITH_TRADECART";
		case 0x1c0b:
			return "UIIT_MSG_INTERACTION_FAIL_IM_BUSY";
		default:
			return null;
	}
}

/*
================
godRecallStatusLabel

One roster row's status cell, the native row text (the row renderer
6087A0, finding claim 3.1).
================
*/
export function godRecallStatusLabel( status: number, copy: ( symbol: string ) => string ): string {
	return copy(
		status === RECALL_IN_LAYER ?
			"UIIT_STT_FORT_SMITH_COMPLETE" :
			status === RECALL_POSSIBLE ?
			"UIIT_CTL_PARTY_SUMMON_POSSILBE" :
			"UIIT_CTL_PARTY_SUMMON_IMPOSSILBE"
	);
}

/*
================
godRecallStatusColor

The status cell's colour (6087A0): 0xFF80DA11 for a member already in the
layer, 0xFF02DA11 for possible, 0xFFD40000 for impossible.
================
*/
export function godRecallStatusColor( status: number ): readonly [number, number, number, number] {
	const word = status === RECALL_IN_LAYER ?
		RECALL_ARGB_IN_LAYER :
		status === RECALL_POSSIBLE ?
		RECALL_ARGB_POSSIBLE :
		RECALL_ARGB_IMPOSSIBLE;
	const channel = ( shift: number ) => (word >>> shift & ARGB_CHANNEL_MAX) / ARGB_CHANNEL_MAX;
	return [
		channel( ARGB_RED_SHIFT ),
		channel( ARGB_GREEN_SHIFT ),
		channel( ARGB_BLUE_SHIFT ),
		channel( ARGB_ALPHA_SHIFT )
	];
}

/*
================
godRecallStatusHelp

The status cell's tooltip: UIIT_STT_PARTY_SUMMON_IMPOSSILBE on an
impossible row only (6087A0), else empty.
================
*/
export function godRecallStatusHelp( status: number, copy: ( symbol: string ) => string ): string {
	return status === RECALL_IMPOSSIBLE ? copy( "UIIT_STT_PARTY_SUMMON_IMPOSSILBE" ) : "";
}

/*
================
godRecallWaitLabel

The time cell, every row: the remaining keeper minutes through "%d %s"
and UIIT_STT_MINUTE (6087A0 writes it after all three status branches).
================
*/
export function godRecallWaitLabel( cooldownMinutes: number, copy: ( symbol: string ) => string ): string {
	return cooldownMinutes + " " + copy( "UIIT_STT_MINUTE" );
}

/*
================
attendantGreeting

What an attendant or exit says over its rows; "" for one that says nothing.
================
*/
export function attendantGreeting( codename: string | undefined, copy: ( symbol: string ) => string ): string {
	return codename === SIEGE_DUNGEON_EXIT_CODENAME ? copy( SIEGE_DUNGEON_EXIT_GREETING ) : "";
}

/*
================
attendantTalkRows

The rows the attendant and exit codenames add to the talk window (finding
claim 4: row 0x3D UIIT_PAG_PARTY_SUMMON, row 0x3E UIIT_STT_DUNGEON_EXIT).
Every other NPC gets none. The English fallbacks are port-only: the two
keys ship through the later-client text completion, but a catalogue
build without it still shows a row.
================
*/
export function attendantTalkRows(
	codename: string | undefined,
	copy: ( symbol: string ) => string
): readonly { readonly id: string; readonly label: string; }[] {
	if ( codename === FW_RECALL_PARTY_CODENAME ) {
		return [ { id: "npc-party-recall", label: copy( "UIIT_PAG_PARTY_SUMMON" ) || "Summon party" } ];
	}
	if ( isInstanceExitCodename( codename ) ) {
		return [ { id: "npc-instance-exit", label: copy( "UIIT_STT_DUNGEON_EXIT" ) || "Exit dungeon" } ];
	}
	return [];
}
