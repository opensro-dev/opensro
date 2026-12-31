/*
===========================================================================

academy-join.ts - the Academy master's side of a matching join

A student's join from the Academy Matching board (0x7592 C->S) reaches the
listing's master as the same opcode inbound. The v1.150 client's
CNetProcessSecond handler (769E30) reads the request and opens message box
kind 0xE (CGInterface_ShowConfirmationWithText); the master's answer goes
out on 0x35D5 (CGInterface_OnMsgBoxResult case 0xB, 6971B0), which the
server's match lane turns into the camp admission and the joiner's 0xB592
ack. Until #6205 the browser client had no inbound 0x7592 at all, so the
master never saw a request and every join hung.

This module owns that request: its decode, the box's lines and the answer
frame. The worker holds the request on AcademyState.joinRequest and answers
a refusal when the box's timer elapses.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { MENTOR_JOIN_ANSWER_OPCODE, MENTOR_JOIN_REQUEST_OPCODE } from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { fillMarkup } from "@/engine/foundation/ui/guide-content";
import { markupLines } from "@/engine/foundation/ui/text-message-box";

// CIFMessageBox_ConfigureByType (52F460) arms state timer 0xA with 0x3A98
// ms on the kind-0xE box; its timer (526580) dispatches the box's unset
// result, which the 0x35D5 composer sends as a refusal.
export const ACADEMY_JOIN_REQUEST_TIMEOUT_MS = 15000;
// 6971B0 case 0xB: an accepted box sends 1, anything else 0.
export const ACADEMY_JOIN_ACCEPT = 1;
export const ACADEMY_JOIN_REFUSE = 0;
// The joiner's CIFPartyJoinProgress pane (GDR_MENTORMATCH_JOIN_PROGRESS,
// the party pane's class) shows for the party pane's 10000 ms.
export const ACADEMY_JOIN_PROGRESS_MS = 10000;
// CharData +0x9C, the country byte the box's race label reads (52F460:
// GlobalDataManager_GetCharCosDataById(model) + 0x9C).
const COUNTRY_CHINESE = 0;
const COUNTRY_EUROPEAN = 1;
// The notify's fields: the echo pair at 0 and 4, two unread dwords, the
// level pair at 16 and 17, the model reference at 18, then the name's u16
// length at 22 and its bytes from 24.
const ECHO_B_AT = 4;
const LEVEL_AT = 16;
const MAX_LEVEL_AT = 17;
const MODEL_AT = 18;
const NAME_LENGTH_AT = 22;
const NAME_AT = 24;
const NAME_MAX_BYTES = 64;
// The text keys the box reads; the UI passes their copies (academyJoinBoxLines).
export const ACADEMY_JOIN_BOX_KEYS = [
	"UIIT_STT_TC_JOIN_REQUEST",
	"UIIT_CTL_WARENETWORK_RESULT_LEVEL",
	"UIIT_CTL_PARTYMATCH_PSEARCH_LIST_RACE",
	"UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_CH",
	"UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_EU"
] as const;
// The box's controls (the UI's ids for its Yes and No).
export const ACADEMY_JOIN_YES = "academy-join-answer:yes";
export const ACADEMY_JOIN_NO = "academy-join-answer:no";
// The answer: the echo pair and the answer byte.
const ANSWER_BYTES = 9;
const ANSWER_AT = 8;

/*
================
AcademyJoinRequest

One request on the master's screen: the echo pair the answer returns, the
joiner's level pair and race, the name, and when the box gives up.
================
*/
export interface AcademyJoinRequest {
	readonly a: number;
	readonly b: number;
	readonly level: number;
	readonly maxLevel: number;
	readonly model: number;
	// The model's country byte, filled by the worker from its reference
	// catalogue; undefined while unknown.
	readonly country?: number;
	readonly name: string;
	readonly expires: number;
}

/*
================
academyJoinRequestPacket

769E30 reads {u32 a, u32 b} into the box record's +0x2C/+0x30, then
CNetProcess_ReadMentorJoinNotify (768200): {u32, u32, u8 level, u8 max
level, u32 model, narrow name}. Null for any other frame.
================
*/
export function academyJoinRequestPacket( frame: WireFrame, nowMs: number ): AcademyJoinRequest | null {
	if ( frame.opcode !== MENTOR_JOIN_REQUEST_OPCODE ) return null;
	const p = frame.payload, v = viewOf( p );
	if ( p.length < NAME_AT ) throw Error( "Truncated academy join request" );
	const a = v.getUint32( 0, true ), b = v.getUint32( ECHO_B_AT, true );
	const level = p[LEVEL_AT]!, maxLevel = p[MAX_LEVEL_AT]!, model = v.getUint32( MODEL_AT, true );
	const size = v.getUint16( NAME_LENGTH_AT, true );
	if ( size === 0 || size > NAME_MAX_BYTES || NAME_AT + size !== p.length ) {
		throw Error( "Invalid academy join request name" );
	}
	const name = new TextDecoder( "windows-1252", { fatal: true } ).decode( p.subarray( NAME_AT ) );
	return {
		a,
		b,
		level,
		maxLevel,
		model,
		name,
		expires: nowMs + ACADEMY_JOIN_REQUEST_TIMEOUT_MS
	};
}

/*
================
academyJoinAnswer

NetClient_Send35D5 (6FE690): {u32 a, u32 b, u8 answer}, the request's own
echo pair first.
================
*/
export function academyJoinAnswer( request: AcademyJoinRequest, accept: boolean ): WireFrame {
	const payload = new Uint8Array( ANSWER_BYTES ), v = new DataView( payload.buffer );
	v.setUint32( 0, request.a, true );
	v.setUint32( ECHO_B_AT, request.b, true );
	payload[ANSWER_AT] = accept ? ACADEMY_JOIN_ACCEPT : ACADEMY_JOIN_REFUSE;
	return { opcode: MENTOR_JOIN_ANSWER_OPCODE, payload };
}

/*
================
academyJoinRaceKey

The race label 52F460 picks from the country byte, or undefined when the
joiner's model is not in the reference catalogue.
================
*/
export function academyJoinRaceKey(
	request: AcademyJoinRequest
): "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_CH" | "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_EU" | undefined {
	if ( request.country === COUNTRY_CHINESE ) return "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_CH";
	if ( request.country === COUNTRY_EUROPEAN ) return "UIIT_CTL_PARTYMATCH_AUTOMATCH_RACE_EU";
	return undefined;
}

/*
================
academyJoinBoxLines

The kind-0xE box's text (52F460): UIIT_STT_TC_JOIN_REQUEST with the
joiner's name, the level row ("%d(%d)" under
UIIT_CTL_WARENETWORK_RESULT_LEVEL) and the race row under
UIIT_CTL_PARTYMATCH_PSEARCH_LIST_RACE when the model is known. The native
box sets the two rows as labelled controls; here they are lines of the
simple box.
================
*/
export function academyJoinBoxLines(
	request: AcademyJoinRequest,
	copy: Readonly<Record<(typeof ACADEMY_JOIN_BOX_KEYS)[number], string>>
): string[] {
	const lines = markupLines( fillMarkup( copy.UIIT_STT_TC_JOIN_REQUEST, [ request.name ] ) );
	lines.push( `${copy.UIIT_CTL_WARENETWORK_RESULT_LEVEL}: ${request.level}(${request.maxLevel})` );
	const race = academyJoinRaceKey( request );
	if ( race ) lines.push( `${copy.UIIT_CTL_PARTYMATCH_PSEARCH_LIST_RACE}: ${copy[race]}` );
	return lines;
}
