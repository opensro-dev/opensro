/*
===========================================================================

academy.ts - the Academy (training camp) state: matching, roster, notice
and opening

Decodes the academy frames into AcademyState and composes its requests:
the matching board (0x7701 / 0x7592), its own-entry register, modify and
delete (0x755D / 0x713E / 0x770B, answered by 0xB55D / 0xB13E / 0xB70B),
the notice (0x7220) and the opening
at the storage NPC (0x72EC, answered by 0xB2EC). The 0x3AC5 status
machine and the 0xB2EC opening carry the same camp record (82AA10).
The cumulated-buff frames ride along: the saved-buff state (0x3CC1,
770E70) and the received-buff list (0xB00C, 770970) feed the magic-state
board's slots 7 and 8, and the slot-7 pass confirm sends 0x700C.

===========================================================================
*/
import { encodeWindows1252 } from "./windows1252";
import type { WireFrame } from "@/engine/contracts/network";
import {
	MENTOR_DELETE_ACK_OPCODE,
	MENTOR_JOIN_ACK_OPCODE,
	MENTOR_LISTING_PAGE_OPCODE,
	MENTOR_MODIFY_ACK_OPCODE,
	MENTOR_REGISTER_ACK_OPCODE,
	TC_BUFF_LIST_OPCODE,
	TC_BUFF_STATE_OPCODE,
	TC_COMPULSORY_GRADUATE_REQUEST_OPCODE,
	TC_DISBAND_REQUEST_OPCODE,
	TC_GRADUATE_REQUEST_OPCODE,
	TC_HONOR_POINTS_COLUMN_OPCODE,
	TC_HONOR_RANK_ANSWER_OPCODE,
	TC_HONOR_RANK_REQUEST_OPCODE,
	TC_INVITE_REQUEST_OPCODE,
	TC_KICK_REQUEST_OPCODE,
	TC_LEAVE_REQUEST_OPCODE,
	TC_NOTICE_EDIT_REQUEST_OPCODE,
	TC_OPEN_ANSWER_OPCODE,
	TC_OPEN_REQUEST_OPCODE,
	TC_PASS_BUFF_REQUEST_OPCODE,
	TC_STATUS_OPCODE
} from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";

// ACADEMY_OPEN_FEE is the gold an opening costs: UIIT_MSG_TC_TRAININGCAMP_OPEN
// names it and 5D26F0 case 6 compares the balance with 0x186A0 before 702BD0
// sends 0x72EC.
export const ACADEMY_OPEN_FEE = 100000;
// ACADEMY_OPEN_LEVEL is 5D9100's floor for the "Academy Establishment" row
// (g_pLocalPlayer+0x820 >= 0x3C).
export const ACADEMY_OPEN_LEVEL = 60;
// 52A9F0 caps the matching register form's title edit at 0x32 chars
// (CIFEdit_SetMaximumTextLength on control 513).
export const ACADEMY_DETAIL_MAX_LENGTH = 50;
// The entry's kind byte: 526800 returns 1 for the student invitation
// (radio 507) and 2 for the second guardian invitation (radio 508), and
// 671F50 sends only those two; 0 is natively "no kind".
export const ACADEMY_KIND_STUDENT = 1;
export const ACADEMY_KIND_GUARDIAN = 2;
export interface AcademyListing {
	readonly id: number;
	readonly kind: number;
	readonly detail: string;
	readonly level: number;
	readonly model: number;
	readonly name: string;
	readonly students: number;
	readonly grade: number;
	readonly graduates: number;
}
export interface AcademyMember {
	readonly id: number;
	readonly name: string;
	readonly kind: number;
	readonly level: number;
	readonly entryLevel: number;
	readonly model: number;
	readonly offline: boolean;
	// 5C54F0: the announced latch (record +0x4d8, sibling roster
	// copy +0x4b8), clear in a fresh roster record. A connect byte
	// prints only while it is clear and sets it; a disconnect byte
	// clears it. Kept beside the stored offline byte (+0x74), which
	// is written either way and gates nothing.
	readonly announced: boolean;
	readonly honor: number;
	readonly location: string;
	readonly war?: number;
	readonly regionId?: number;
	readonly x?: number;
	readonly y?: number;
	readonly z?: number;
}
export interface AcademyHonorRow {
	readonly ranking: number;
	readonly rank: number;
	readonly name: string;
	readonly level: number;
	readonly maxLevel: number;
	readonly graduates: number;
	readonly guild: string;
}
// 770E70: the saved (cumulated) buff a 0x3CC1 show state lights slot 7
// with: the window minutes remaining and the accumulated value, held
// from the receipt instant so the board can count the window down.
export interface AcademySavedBuff {
	readonly minutes: number;
	readonly value: number;
	readonly receivedAtMs: number;
}
// 770970: one received (reserved) buff row of the 0xB00C list - slot 8,
// keyed by the donor's camp member id.
export interface AcademyReceivedBuff {
	readonly memberId: number;
	readonly minutes: number;
	readonly value: number;
	readonly receivedAtMs: number;
}
// The player's own matching entry, held from the register/modify acks
// (0xB55D / 0xB13E) until the delete ack (0xB70B) clears it. The listing
// never carries it separately: the board puts the own row first instead.
export interface AcademyOwnEntry {
	readonly id: number;
	readonly kind: number;
	readonly detail: string;
}
export interface AcademyState {
	readonly members?: readonly AcademyMember[];
	readonly localMemberId?: number;
	readonly evaluation?: number;
	readonly subject?: string;
	readonly contents?: string;
	readonly member: boolean;
	readonly page: number;
	readonly pages: number;
	readonly rows: readonly AcademyListing[];
	readonly own: AcademyOwnEntry | null;
	readonly request: {
		readonly kind: "page" | "join" | "register" | "modify" | "delete";
		readonly id: number;
	} | null;
	// The master's open join request (academy-join.ts, #6205) and when this
	// client's own join started (its progress pane's gauge).
	readonly joinRequest?: import("./academy-join").AcademyJoinRequest | null;
	readonly joinStarted?: number;
	readonly result: number | null;
	// Count of accepted openings (0xB2EC [1]); 76FBA0 then opens the
	// Academy tab (CGInterface_OpenAcademyTab), which the UI does on a change.
	readonly opened?: number;
	// 771750 -> 69EEE0: each accepted 0xB2D0 replaces the Honor Ranking list
	// and opens CIFApprenticeShipHonorRanking at page 0.
	readonly honorRanks?: {
		readonly rows: readonly AcademyHonorRow[];
		readonly sequence: number;
	};
	// Port-only (SRO_ACTIVITY_HONOR, 0x3FD5): the shard ranks characters by
	// weekly honor points, which the rows' graduate count carries, so the
	// window heads that column "Honor Points". Absent: the native head.
	readonly honorPointsColumn?: boolean;
	// The saved buff (0x3CC1) and the received rows (0xB00C) behind the
	// magic-state board's slots 7 and 8. Absent while nothing is live.
	readonly savedBuff?: AcademySavedBuff;
	readonly receivedBuffs?: readonly AcademyReceivedBuff[];
}
export type AcademyCommand =
	| { readonly kind: "academy-page"; readonly page: number; }
	| {
		readonly kind: "academy-join";
		readonly id: number;
	}
	| {
		readonly kind: "academy-register" | "academy-modify";
		readonly recruit: number;
		readonly detail: string;
	}
	| { readonly kind: "academy-delete"; }
	| { readonly kind: "academy-notice"; readonly subject: string; readonly contents: string; }
	| {
		readonly kind: "academy-open";
	}
	| { readonly kind: "academy-honor-rank"; readonly gid: number; }
	| { readonly kind: "academy-invite"; readonly gid: number; }
	| { readonly kind: "academy-disband"; }
	| { readonly kind: "academy-leave"; }
	| { readonly kind: "academy-graduate"; readonly satisfaction: number; }
	| { readonly kind: "academy-kick"; readonly name: string; }
	| { readonly kind: "academy-compulsory-graduate"; readonly name: string; }
	| { readonly kind: "academy-pass-buff"; }
	| { readonly kind: "academy-join-answer"; readonly accept: boolean; };
/*
================
academyBootstrap
================
*/
export function academyBootstrap( value: unknown ): AcademyState | undefined {
	const member = (value as { academyMember?: unknown; }).academyMember;
	if ( member === undefined ) return undefined;
	if ( typeof member !== "boolean" ) throw Error( "Invalid academy membership" );
	// Pages are 1-based, the party matching board's convention: the listing
	// answer's page byte is the page shown, starting at 1.
	return { member, page: 1, pages: 0, rows: [], own: null, request: null, result: null };
}
/*
================
academyCanJoin

Native 671a50 checks current level, independently of the under-40 entry icon.
================
*/
export function academyCanJoin( state: AcademyState, id: number, level: number | undefined ): boolean {
	return !state.member && level !== undefined && Number.isInteger( level ) && level > 0 && level < 60 &&
		state.rows.some( r => r.id === id );
}
/*
================
academyJoinLabel

62E540: the matching window's status label (child 5, the surface the
JOIN_PROGRESS node authors). Mode 1 formats
UIIT_STT_PARTYMATCH_JOIN_PROGRESS with the applicant and the camp
names while an application runs - the pair this returns. Mode 2's
UIIT_MSG_TC_JOIN_ERROR_DUPLE hangs on a window-side duplicate state
(672280) with no port counterpart yet; it is held, not painted over
the normal pending window.
================
*/
export function academyJoinLabel(
	state: AcademyState
): { readonly key: string; readonly campName: string; } | null {
	if ( state.request?.kind !== "join" ) return null;
	const row = state.rows.find( r => r.id === state.request?.id );
	return { key: "UIIT_STT_PARTYMATCH_JOIN_PROGRESS", campName: row?.name ?? "" };
}
/*
================
academyRequest
================
*/
export function academyRequest(
	state: AcademyState,
	command: Extract<
		AcademyCommand,
		{ kind: "academy-page" | "academy-join" | "academy-register" | "academy-modify" | "academy-delete"; }
	>,
	level?: number
): { state: AcademyState; frame: WireFrame; } {
	if ( state.request ) throw Error( "Academy request in progress" );
	let payload: Uint8Array, opcode: number, pending: NonNullable<AcademyState["request"]>;
	if ( command.kind === "academy-page" ) {
		if ( !Number.isInteger( command.page ) || command.page < 1 || command.page > 255 ) {
			throw Error( "Invalid academy page" );
		}
		payload = Uint8Array.of( command.page );
		opcode = 0x7701;
		pending = { kind: "page", id: command.page };
	} else if ( command.kind === "academy-join" ) {
		if ( !academyCanJoin( state, command.id, level ) ) throw Error( "No eligible academy selection" );
		payload = new Uint8Array( 4 );
		new DataView( payload.buffer ).setUint32( 0, command.id, true );
		opcode = 0x7592;
		pending = { kind: "join", id: command.id };
	} else if ( command.kind === "academy-delete" ) {
		if ( !state.own ) throw Error( "No owned academy entry" );
		payload = new Uint8Array( 4 );
		new DataView( payload.buffer ).setUint32( 0, state.own.id, true );
		// NetClient_Send770B: {u32 entryId}, answered by 0xB70B.
		opcode = 0x770b;
		pending = { kind: "delete", id: state.own.id };
	} else {
		const modify = command.kind === "academy-modify";
		if ( modify ? !state.own : state.own ) throw Error( "Academy registration ownership mismatch" );
		if (
			(command.recruit !== ACADEMY_KIND_STUDENT && command.recruit !== ACADEMY_KIND_GUARDIAN) ||
			!command.detail.length ||
			command.detail.length > ACADEMY_DETAIL_MAX_LENGTH
		) throw Error( "Invalid academy registration" );
		// NetClient_Send755D / NetClient_Send713E share one body: {u32
		// entryId (0 before a registration exists), u32 dword04, u8 kind,
		// wide detail}, answered by 0xB55D / 0xB13E.
		const bytes: number[] = [], detail = command.detail;
		const u32 = ( n: number ) => bytes.push( n & 255, n >>> 8 & 255, n >>> 16 & 255, n >>> 24 & 255 );
		u32( modify ? state.own!.id : 0 );
		u32( 0 );
		bytes.push( command.recruit, detail.length & 255, detail.length >>> 8 & 255 );
		for ( let i = 0; i < detail.length; i++ ) {
			const c = detail.charCodeAt( i );
			bytes.push( c & 255, c >>> 8 );
		}
		payload = Uint8Array.from( bytes );
		opcode = modify ? 0x713e : 0x755d;
		pending = { kind: modify ? "modify" : "register", id: modify ? state.own!.id : 0 };
	}
	return {
		state: { ...state, request: pending, result: null },
		frame: { opcode, payload }
	};
}
// v1.150 769720 / 769ca0. A join acknowledgement is not membership authority.
// ACADEMY_OPEN_WAIT_CODE is UIIT_MSG_TC_ERROR_NOT_OPEN_7D, the one 0xB2EC
// refusal 76FBA0 reads four more bytes after.
const ACADEMY_OPEN_WAIT_CODE = 0x1c;

/*
================
academyPacket
================
*/
export function academyPacket( state: AcademyState, frame: WireFrame, nowMs = 0, localName = "" ): AcademyState | null {
	const p = frame.payload, v = viewOf( p );
	let at = 0;
	const u = ( size: number ) => {
		if ( at + size > p.length ) throw Error( "Truncated academy packet" );
		const n = size === 1 ? p[at]! : size === 2 ? v.getUint16( at, true ) : v.getUint32( at, true );
		at += size;
		return n;
	};
	const str = ( wide: boolean ) => {
		const size = u( 2 ) * (wide ? 2 : 1);
		if ( size > 8192 || at + size > p.length ) throw Error( "Invalid academy string" );
		const s = new TextDecoder( wide ? "utf-16le" : "windows-1252", { fatal: true } ).decode(
			p.subarray( at, at + size )
		);
		at += size;
		return s;
	};
	// 8290E0 / 827890: retain the roster; membership alone cannot present the Academy pane.
	const signed = () => u( 2 ) << 16 >> 16;
	const memberRow = (): AcademyMember => {
		u( 4 );
		const id = u( 4 ), model = u( 4 );
		const name = str( false ), kind = u( 1 );
		u( 1 );
		for ( let j = 0; j < 16; j++ ) u( 1 );
		const entryLevel = u( 1 ),
			level = u( 1 ),
			honor = u( 4 ),
			offline = u( 1 ) === 1,
			war = u( 4 ),
			regionId = u( 2 ),
			x = signed(),
			y = signed(),
			z = signed(),
			location = str( false );
		if ( !id || kind > 2 ) throw Error( "Invalid academy member" );
		return {
			id,
			name,
			kind,
			entryLevel,
			level,
			model,
			offline,
			announced: false,
			honor,
			location,
			war,
			regionId,
			x,
			y,
			z
		};
	};
	// 774B5F (case 6 => wire subtype 7) updates only the two notice fields.
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 7 ) {
		u( 1 );
		const subject = str( false ), contents = str( false );
		if ( at !== p.length ) throw Error( "Trailing academy notice bytes" );
		return { ...state, subject, contents };
	}
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 1 ) {
		if ( p.length !== 1 ) throw Error( "Trailing academy dissolution bytes" );
		return {
			...state,
			member: false,
			members: [],
			localMemberId: undefined,
			...(state.evaluation !== undefined ? { evaluation: undefined } : {}),
			subject: undefined,
			contents: undefined
		};
	}
	if ( frame.opcode === TC_STATUS_OPCODE && (p[0] === 3 || p[0] === 4) ) {
		const status = u( 1 ), id = u( 4 ), flag = u( 1 );
		if ( at !== p.length ) throw Error( "Trailing academy removal bytes" );
		if ( status === 3 ? ![ 1, 2, 3 ].includes( flag ) : ![ 0, 1 ].includes( flag ) ) return state;
		if ( !(state.members ?? []).some( m => m.id === id ) ) throw Error( "Unknown academy member removal" );
		if ( id === state.localMemberId && !(status === 3 && flag === 3) ) {
			return {
				...state,
				member: false,
				members: [],
				localMemberId: undefined,
				...(state.evaluation !== undefined ? { evaluation: undefined } : {})
			};
		}
		return { ...state, members: state.members?.filter( m => m.id !== id ) };
	}
	// 774D78 (case 0xB => wire subtype 12) updates the camp evaluation tier (+0x34).
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 12 ) {
		u( 1 );
		const evaluation = u( 1 );
		if ( at !== p.length ) throw Error( "Trailing academy evaluation bytes" );
		return { ...state, evaluation };
	}
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 13 ) {
		u( 1 );
		const id = u( 4 ),
			location = str( false ),
			war = u( 4 ),
			regionId = u( 2 ),
			x = signed(),
			y = signed(),
			z = signed();
		if ( at !== p.length ) throw Error( "Trailing academy location bytes" );
		return {
			...state,
			members: state.members?.map( m => m.id === id ? { ...m, location, war, regionId, x, y, z } : m )
		};
	}
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 5 ) {
		u( 1 );
		const id = u( 4 ), flag = u( 1 );
		let patch: Partial<AcademyMember> = {};
		if ( flag === 1 ) {
			// 5C54F0: the offline byte is stored (+0x74) either way;
			// the announced latch follows the leg - set by a connect
			// byte, cleared by a disconnect byte.
			patch = u( 1 ) === 1 ? { offline: true, announced: false } : { offline: false, announced: true };
		} else if ( flag === 2 ) patch = { level: u( 1 ) };
		else if ( flag === 3 ) patch = { honor: u( 4 ) };
		else if ( flag === 6 ) patch = { entryLevel: u( 1 ) };
		if ( at !== p.length ) throw Error( "Trailing academy status bytes" );
		if ( !(state.members ?? []).some( m => m.id === id ) ) throw Error( "Unknown academy member status" );
		return { ...state, members: state.members?.map( m => m.id === id ? { ...m, ...patch } : m ) };
	}
	// 773C60 switches on subtype minus one; case 9 is wire subtype 10.
	// 774D4B..774D6E: result 2 reads one error byte, without replacing the roster.
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 10 && p[1] === 2 ) {
		u( 1 );
		u( 1 );
		u( 1 );
		if ( at !== p.length ) throw Error( "Trailing academy membership failure bytes" );
		return state;
	}
	// 82AA10 / 8290E0: the camp record the status-10 seed and the 0xB2EC
	// opening share - the local member id, a 16-byte block plus the +0x34
	// evaluation byte, the notice and the counted roster.
	const campRecord = (): AcademyState => {
		const localMemberId = u( 4 );
		for ( let i = 0; i < 16; i++ ) u( 1 );
		const evaluation = u( 1 );
		const subject = str( false ), contents = str( false ), count = u( 1 );
		if ( count > 8 ) throw Error( "Academy roster exceeds native capacity" );
		const members: AcademyMember[] = [];
		for ( let i = 0; i < count; i++ ) {
			const row = memberRow();
			if ( members.some( m => m.id === row.id ) ) throw Error( "Duplicate academy member" );
			members.push( row );
		}
		if ( at !== p.length ) throw Error( "Trailing academy seed bytes" );
		return {
			...state,
			member: members.some( m => m.id === localMemberId ),
			localMemberId,
			...(evaluation || state.evaluation !== undefined ? { evaluation: evaluation || undefined } : {}),
			subject,
			contents,
			members
		};
	};
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 10 && p[1] === 1 ) {
		u( 1 );
		u( 1 );
		return campRecord();
	}
	// 76FBA0: [1] and the new camp; [2] and a category-0x1D code, followed by
	// a u32 only for 0x1C (the reopen wait). A refusal changes no state.
	if ( frame.opcode === TC_OPEN_ANSWER_OPCODE ) {
		const result = u( 1 );
		if ( result === 1 ) return { ...campRecord(), opened: (state.opened ?? 0) + 1 };
		if ( result !== 2 ) throw Error( "Invalid academy opening answer" );
		if ( u( 1 ) === ACADEMY_OPEN_WAIT_CODE ) u( 4 );
		if ( at !== p.length ) throw Error( "Trailing academy opening bytes" );
		return state;
	}
	if ( frame.opcode === TC_STATUS_OPCODE && p[0] === 2 ) {
		u( 1 );
		const row = memberRow();
		if ( at !== p.length ) throw Error( "Trailing academy member bytes" );
		const members = [ ...(state.members ?? []).filter( m => m.id !== row.id ), row ];
		if ( members.length > 8 ) throw Error( "Academy roster exceeds native capacity" );
		return { ...state, members };
	}
	if ( frame.opcode === MENTOR_LISTING_PAGE_OPCODE ) {
		const flag = u( 1 );
		if ( flag !== 1 ) {
			const result = u( 1 );
			if ( flag !== 2 || at !== p.length ) throw Error( "Invalid academy failure" );
			return { ...state, request: state.request?.kind === "page" ? null : state.request, result };
		}
		const page = u( 1 ), pages = u( 1 ), count = u( 1 );
		if ( count > 12 ) throw Error( "Academy page exceeds native slots" );
		const rows: AcademyListing[] = [], ids = new Set<number>();
		for ( let i = 0; i < count; i++ ) {
			const id = u( 4 );
			u( 4 );
			const kind = u( 1 ), detail = str( true );
			u( 4 );
			u( 1 );
			const level = u( 1 ),
				model = u( 4 ),
				name = str( false ),
				students = u( 4 ),
				grade = u( 1 ),
				graduates = u( 4 );
			u( 4 );
			if ( !id || ids.has( id ) ) throw Error( "Duplicate academy listing" );
			ids.add( id );
			rows.push( { id, kind, detail, level, model, name, students, grade, graduates } );
		}
		if ( at !== p.length ) throw Error( "Trailing academy page bytes" );
		// 0x769A30: the native row loop compares each requester name with
		// the local player's and commits the first match as the own record
		// (MentorMatchManager_SetOwnRecord, 0x676D80), so an entry made
		// before this session still lights Modify and Delete.
		const mine = localName ? rows.find( row => row.name === localName ) : undefined;
		return {
			...state,
			page,
			pages,
			rows,
			own: mine ? { id: mine.id, kind: mine.kind, detail: mine.detail } : state.own,
			request: state.request?.kind === "page" ? null : state.request,
			result: null
		};
	}
	if ( frame.opcode === MENTOR_JOIN_ACK_OPCODE ) {
		const flag = u( 1 ), result = u( 1 );
		if ( (flag !== 1 && flag !== 2) || at !== p.length ) throw Error( "Invalid academy join result" );
		return { ...state, request: state.request?.kind === "join" ? null : state.request, result };
	}
	// The own-entry acks: 0xB55D carries one more u32 (the camp's student
	// count) than 0xB13E; both commit the own snapshot they describe.
	if ( frame.opcode === MENTOR_REGISTER_ACK_OPCODE || frame.opcode === MENTOR_MODIFY_ACK_OPCODE ) {
		const pending = frame.opcode === MENTOR_REGISTER_ACK_OPCODE ? "register" : "modify",
			request = state.request?.kind === pending ? null : state.request,
			flag = u( 1 );
		if ( flag !== 1 ) {
			const result = u( 1 );
			if ( flag !== 2 || at !== p.length ) throw Error( "Invalid academy registration result" );
			return { ...state, request, result };
		}
		const id = u( 4 );
		u( 4 );
		const kind = u( 1 ), detail = str( true );
		if ( frame.opcode === MENTOR_REGISTER_ACK_OPCODE ) u( 4 );
		if ( at !== p.length ) throw Error( "Trailing academy registration bytes" );
		if ( !id ) throw Error( "Invalid academy registration" );
		return { ...state, own: { id, kind, detail }, request, result: null };
	}
	if ( frame.opcode === MENTOR_DELETE_ACK_OPCODE ) {
		const request = state.request?.kind === "delete" ? null : state.request, flag = u( 1 );
		if ( flag !== 1 ) {
			const result = u( 1 );
			if ( flag !== 2 || at !== p.length ) throw Error( "Invalid academy delete result" );
			return { ...state, request, result };
		}
		const id = u( 4 );
		if ( at !== p.length ) throw Error( "Trailing academy delete bytes" );
		return { ...state, own: state.own?.id === id ? null : state.own, request, result: null };
	}
	// 771750: [1] and up to 50 honor-rank rows; [2] and one category-0x1D error byte.
	// Port-only (SRO_ACTIVITY_HONOR): {u8 1} before each 0xB2D0 of the
	// Activity Honor ranking. Any other body is a broken frame.
	if ( frame.opcode === TC_HONOR_POINTS_COLUMN_OPCODE ) {
		if ( p.length !== 1 || p[0] !== 1 ) throw Error( "Invalid honor points column frame" );
		return state.honorPointsColumn ? state : { ...state, honorPointsColumn: true };
	}
	if ( frame.opcode === TC_HONOR_RANK_ANSWER_OPCODE ) {
		const result = u( 1 );
		if ( result === 2 ) {
			u( 1 );
			if ( at !== p.length ) throw Error( "Trailing academy honor ranking bytes" );
			return state;
		}
		if ( result !== 1 ) throw Error( "Invalid academy honor ranking answer" );
		const count = u( 1 );
		if ( count > 50 ) throw Error( "Academy honor ranking exceeds native capacity" );
		const rows: AcademyHonorRow[] = [];
		for ( let i = 0; i < count; i++ ) {
			const ranking = u( 4 ),
				rank = u( 1 ),
				name = str( false ),
				level = u( 1 ),
				maxLevel = u( 1 ),
				graduates = u( 4 ),
				guild = str( false );
			rows.push( { ranking, rank, name, level, maxLevel, graduates, guild } );
		}
		if ( at !== p.length ) throw Error( "Trailing academy honor ranking bytes" );
		return {
			...state,
			honorRanks: { rows, sequence: (state.honorRanks?.sequence ?? 0) + 1 }
		};
	}
	// 770E70: the saved-buff state frame. The show states (0/1/7) carry
	// [u32 minutes][u32 value] and light slot 7 for minutes*60000+1 ms;
	// the clears (5/8/9) are the state byte alone and empty the slot;
	// states 2/3/4/6 are read and ignored.
	if ( frame.opcode === TC_BUFF_STATE_OPCODE ) {
		const buffState = u( 1 );
		if ( buffState === 0 || buffState === 1 || buffState === 7 ) {
			const minutes = u( 4 ), value = u( 4 );
			if ( at !== p.length ) throw Error( "Trailing academy buff state bytes" );
			return { ...state, savedBuff: { minutes, value, receivedAtMs: nowMs } };
		}
		if ( at !== p.length ) throw Error( "Trailing academy buff state bytes" );
		if ( buffState === 5 || buffState === 8 || buffState === 9 ) {
			return { ...state, savedBuff: undefined };
		}
		return state;
	}
	// 770970: the received-buff list. Modes 0/1 upsert the rows they
	// carry ([u32 minutes][u32 member id][u32 value] under a signed
	// count), modes 5/8/9 remove the rows they carry, and mode 2 is
	// the byte-only pass refusal (its print is academyBuffNotices').
	if ( frame.opcode === TC_BUFF_LIST_OPCODE ) {
		const mode = u( 1 );
		if ( mode === 2 ) {
			if ( at !== p.length ) throw Error( "Trailing academy buff list bytes" );
			return state;
		}
		if ( mode !== 0 && mode !== 1 && mode !== 5 && mode !== 8 && mode !== 9 ) {
			throw Error( "Invalid academy buff list mode" );
		}
		const count = u( 1 ) << 24 >> 24, rows: AcademyReceivedBuff[] = [];
		for ( let i = 0; i < count; i++ ) {
			const minutes = u( 4 ), memberId = u( 4 ), value = u( 4 );
			rows.push( { memberId, minutes, value, receivedAtMs: nowMs } );
		}
		if ( at !== p.length ) throw Error( "Trailing academy buff list bytes" );
		if ( mode === 5 || mode === 8 || mode === 9 ) {
			const gone = new Set( rows.map( r => r.memberId ) );
			return {
				...state,
				receivedBuffs: (state.receivedBuffs ?? []).filter( r => !gone.has( r.memberId ) )
			};
		}
		const receivedBuffs = [ ...(state.receivedBuffs ?? []) ];
		for ( const row of rows ) {
			const held = receivedBuffs.findIndex( r => r.memberId === row.memberId );
			if ( held >= 0 ) receivedBuffs[held] = row;
			else receivedBuffs.push( row );
		}
		return { ...state, receivedBuffs };
	}
	return null;
}

/*
================
academyRank

81E9F0: rank is derived from role and current level, not the wire entry-level byte.
================
*/
export function academyRank( member: AcademyMember ): number {
	const { kind, level } = member;
	return kind === 0 ?
		(level >= 60 ? 7 : 0) :
		kind === 1 ?
		(level >= 50 ? 6 : level >= 40 ? 5 : 0) :
		level > 30 ?
		4 :
		level > 20 ?
		3 :
		level > 10 ?
		2 :
		level >= 1 ?
		1 :
		0;
}

/*
================
academyNoticeRequest

5F46F0 mode 2 validates before 704190 sanitizes and converts through 78E490/4B6960.
Native edit controls expose NUL-terminated UTF-16 text. Preserve spaces; no trim.
================
*/
export function academyNoticeRequest( subject: string, contents: string ): WireFrame | null {
	const fields = [ subject, contents ].map( s => s.split( "\0", 1 )[0]! );
	if ( fields.some( s => s.length === 0 ) ) return null;
	const encoded = fields.map( s => encodeWindows1252( s.replace( /["';]/g, " " ) ) );
	if ( encoded.some( s => s.length > 65535 ) ) throw Error( "Academy notice exceeds wire string length" );
	const payload = new Uint8Array( 4 + encoded[0]!.length + encoded[1]!.length ),
		view = new DataView( payload.buffer );
	let at = 0;
	for ( const bytes of encoded ) {
		view.setUint16( at, bytes.length, true );
		at += 2;
		payload.set( bytes, at );
		at += bytes.length;
	}
	return { opcode: TC_NOTICE_EDIT_REQUEST_OPCODE, payload };
}

/*
================
academyOpenRequest

702BD0's 0x72EC: one u32, which natively is the confirm box's own UI id
(5D26F0 pushes its wParam). The server reads and ignores it, so the port
sends zero.
================
*/
export function academyOpenRequest(): WireFrame {
	return { opcode: TC_OPEN_REQUEST_OPCODE, payload: new Uint8Array( 4 ) };
}

/*
================
academyHonorRankRequest

703070's 0x72D0: [u32 gid] from 5D9CF0 row 0x2E on the storage NPC.
================
*/
export function academyHonorRankRequest( gid: number ): WireFrame {
	const payload = new Uint8Array( 4 );
	new DataView( payload.buffer ).setUint32( 0, gid >>> 0, true );
	return { opcode: TC_HONOR_RANK_REQUEST_OPCODE, payload };
}

/*
================
academyInviteRequest

702C90's 0x76B1: [u32 gid], the selected player (or the rider of a
selected mounted pet), sent by the academy window's Invite button
(CIFApprenticeShip_OnInviteBtn 5C4FD0) when the local player leads the
academy.
================
*/
export function academyInviteRequest( gid: number ): WireFrame {
	const payload = new Uint8Array( 4 );
	new DataView( payload.buffer ).setUint32( 0, gid >>> 0, true );
	return { opcode: TC_INVITE_REQUEST_OPCODE, payload };
}

/*
================
academyDisbandRequest

702E70's 0x77C5: empty payload from 5C53C0 confirm case 1 (dissolve).
================
*/
export function academyDisbandRequest(): WireFrame {
	return { opcode: TC_DISBAND_REQUEST_OPCODE, payload: new Uint8Array( 0 ) };
}

/*
================
academyLeaveRequest

702FD0's 0x7785: empty payload from 5C76C0 confirm case 4 (leave).
================
*/
export function academyLeaveRequest(): WireFrame {
	return { opcode: TC_LEAVE_REQUEST_OPCODE, payload: new Uint8Array( 0 ) };
}

/*
================
academyGraduateRequest

702F10's 0x710A: [u8 satisfaction] (4..0 from 6E9AC0, or 0 from 5C76C0 case 5).
================
*/
export function academyGraduateRequest( satisfaction: number ): WireFrame {
	if ( !Number.isInteger( satisfaction ) || satisfaction < 0 || satisfaction > 4 ) {
		throw Error( "Invalid academy graduate satisfaction" );
	}
	return { opcode: TC_GRADUATE_REQUEST_OPCODE, payload: Uint8Array.of( satisfaction ) };
}

/*
================
encodeAcademyMemberName

704BB0 / 704D30 write [u16 len][Windows-1252 bytes] for the target member's name.
================
*/
function encodeAcademyMemberName( name: string ): Uint8Array {
	const clean = name.split( "\0", 1 )[0]!;
	if ( !clean.length ) throw Error( "Empty academy member name" );
	const bytes = encodeWindows1252( clean );
	if ( bytes.length > 65535 ) throw Error( "Academy member name exceeds wire string length" );
	const payload = new Uint8Array( 2 + bytes.length );
	new DataView( payload.buffer ).setUint16( 0, bytes.length, true );
	payload.set( bytes, 2 );
	return payload;
}

/*
================
academyKickRequest

704BB0's 0x74D4: [u16 len][Windows-1252 name] from 5C76C0 confirm case 2 (ban).
================
*/
export function academyKickRequest( name: string ): WireFrame {
	return { opcode: TC_KICK_REQUEST_OPCODE, payload: encodeAcademyMemberName( name ) };
}

/*
================
academyCompulsoryGraduateRequest

704D30's 0x736D: [u16 len][Windows-1252 name] from 5C76C0 confirm case 1.
================
*/
export function academyCompulsoryGraduateRequest( name: string ): WireFrame {
	return { opcode: TC_COMPULSORY_GRADUATE_REQUEST_OPCODE, payload: encodeAcademyMemberName( name ) };
}

/*
================
academyPassBuffRequest

The slot-7 pass confirm's Yes (simple-box type 9's result dispatch):
C->S 0x700C with an empty payload, moving the saved buff to the
Guardian as a received row.
================
*/
export function academyPassBuffRequest(): WireFrame {
	return { opcode: TC_PASS_BUFF_REQUEST_OPCODE, payload: new Uint8Array( 0 ) };
}

// A transfer preserves membership and the roster, but old replies must not open windows again.
export function continuedAcademy( state: AcademyState ): AcademyState {
	const { honorRanks, opened, ...camp } = state;
	return { ...camp, member: true, request: null, result: null };
}
