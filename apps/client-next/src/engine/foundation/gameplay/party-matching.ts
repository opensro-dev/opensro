/*
===========================================================================

party-matching.ts - party listings and correlated approval requests.

Wire decoding, admission and deadlines share this owner so timer and button
responses cannot disagree about which request is still answerable.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { readPartyMember, readPublicCardMember, type PartyMember } from "./party-member";
import type { SystemNotice } from "./system-notices";
import { NO_JOB_CLASS } from "./job-guild";
import { NATIVE_LEVEL_CAP } from "./level-cap";
import {
	PARTY_JOIN_ACK_OPCODE,
	PARTY_JOIN_ANSWER_OPCODE,
	PARTY_MATCH_MEMBERS_REPLY_OPCODE,
	PARTY_MATCH_MEMBERS_REQUEST_OPCODE,
	PARTY_MODIFY_ACK_OPCODE,
	PARTY_REGISTER_ACK_OPCODE
} from "@/engine/contracts/opcodes";
import { viewOf } from "@/engine/foundation/binary/byte-view";
const PARTY_JOIN_TIMEOUT_MS = 10000;
const PARTY_JOIN_NO_REPLY = 2;
// The member card reply's status byte (v1.696 0xB06F, handler 0xcbce60).
const MEMBERS_LISTED = 1, MEMBERS_REFUSED = 2;
// CNIFPartyToolTip has eight member rows (party_tooltip_ptinfo 175..73).
export const PARTY_MATCH_CARD_ROWS = 8;
const U32_MAX = 0xffffffff;

/*
================
PartyRegistration
================
*/
export interface PartyRegistration {
	readonly id: number;
	readonly party: number;
	readonly type: number;
	readonly purpose: number;
	readonly min: number;
	readonly max: number;
	readonly title: string;
}
/*
================
PartyListing
================
*/
export interface PartyListing extends PartyRegistration {
	readonly name: string;
	readonly race: number;
	readonly members: number;
}
/*
================
PartyJoinRequest
================
*/
export interface PartyJoinRequest {
	readonly expires: number;
	readonly a: number;
	readonly b: number;
	readonly native7c0: number;
	readonly primary: number;
	readonly secondary: number;
	readonly flags: number;
	readonly member: PartyMember;
}
/*
================
PartyMatching
================
*/
export interface PartyMatching {
	readonly joining?: { readonly name: string; readonly since: number; } | null;
	readonly auto: readonly number[];
	readonly page: number;
	readonly pages: number;
	readonly rows: readonly PartyListing[];
	// The local player's own listing (PartyMatchManager +0x08). It lives until
	// a delete reply clears it: a list page that does not show it keeps it.
	readonly own: PartyRegistration | null;
	readonly request: PartyJoinRequest | null;
	readonly pending: "page" | "join" | "register" | "modify" | "delete" | null;
	readonly result: number | null;
	// Port-only (SRO_V1696_SOCIAL): the v1.696 member card of a right-clicked
	// listing; members is null until the reply arrives.
	readonly card?: PartyMatchCard | null;
	// Card requests sent and not yet answered. The reply carries no listing
	// (v1.696's 0xB06F layout), so only the reply to the newest request,
	// the one that brings this to zero, may fill or close the card.
	readonly cardUnanswered?: number;
}
/*
================
PartyMatchCard
================
*/
export interface PartyMatchCard {
	readonly listing: number;
	readonly members: readonly PartyMember[] | null;
}
/*
================
PartyMatchCommand
================
*/
export type PartyMatchCommand =
	| { readonly kind: "party-match-auto"; readonly ids: readonly number[]; }
	| { readonly kind: "party-match-auto-stop"; }
	| { readonly kind: "party-match-page"; readonly page: number; }
	| { readonly kind: "party-match-join"; readonly id: number; }
	| {
		readonly kind: "party-match-search";
		readonly filter: {
			readonly name: string;
			readonly purpose: number;
			readonly min: number;
			readonly max: number;
		};
	}
	| {
		readonly kind: "party-match-register" | "party-match-modify";
		readonly registration: Omit<PartyRegistration, "id">;
	}
	| { readonly kind: "party-match-delete"; }
	| { readonly kind: "party-match-card"; readonly id: number; }
	| { readonly kind: "party-match-card-close"; }
	| { readonly kind: "party-match-answer"; readonly a: number; readonly b: number; readonly answer: 0 | 1 | 2; };
/*
================
emptyPartyMatching
================
*/
export function emptyPartyMatching(): PartyMatching {
	return { auto: [], page: 1, pages: 0, rows: [], own: null, request: null, pending: null, result: null };
}
/*
================
partyMatchOvertaken

Whether the worker's state moved on while the command waited in its queue:
another request is out, the listing went with the last page, or the join
request was answered or replaced. The click answered a window that is no
longer shown, so nothing is sent; 635444 (join) and 634C80 (whisper) look the
listing up in the current page the same way.
================
*/
export function partyMatchOvertaken( state: PartyMatching, command: PartyMatchCommand ): boolean {
	const listed = ( id: number ) => state.rows.some( row => row.id === id );
	switch ( command.kind ) {
		case "party-match-page":
			return !!state.pending;
		case "party-match-join":
			return !!state.pending || !listed( command.id );
		case "party-match-auto":
			return !!state.pending || !command.ids.every( listed );
		case "party-match-card":
			return !listed( command.id );
		case "party-match-answer":
			return state.request?.a !== command.a || state.request.b !== command.b;
		default:
			return false;
	}
}
/*
================
partyMatchRequest

A registration's window may not pass levelCap: the shard's configured cap
as published at world entry, the native cap until then (#1749). The
server refuses the same window at its own gate, so the pair moves
together.
================
*/
export function partyMatchRequest(
	state: PartyMatching,
	command: PartyMatchCommand,
	now = 0,
	levelCap: number = NATIVE_LEVEL_CAP
): { state: PartyMatching; frame: WireFrame | null; } {
	const bytes: number[] = [];
	const u = ( x: number, n: number ) => {
		if ( !Number.isInteger( x ) || x < 0 || x > (n === 4 ? 0xffffffff : 255) ) {
			throw Error( "Invalid party matching request" );
		}
		for ( let i = 0; i < n; i++ ) bytes.push( (x >>> (i * 8)) & 255 );
	};
	if ( command.kind === "party-match-auto-stop" ) return { state: { ...state, auto: [] }, frame: null };
	if ( command.kind === "party-match-auto" ) {
		if ( state.pending ) throw Error( "Party matching request pending" );
		if (
			command.ids.length > 10 || new Set( command.ids ).size !== command.ids.length ||
			command.ids.some( id => !state.rows.some( r => r.id === id ) )
		) throw Error( "Invalid auto-match candidates" );
		const [id, ...auto] = command.ids;
		if ( id === undefined ) return { state: { ...state, auto: [], result: 2 }, frame: null };
		const out = partyMatchRequest( { ...state, auto }, { kind: "party-match-join", id }, now, levelCap );
		return out;
	}
	if ( command.kind === "party-match-answer" ) {
		if (
			!state.request || state.request.a !== command.a || state.request.b !== command.b ||
			![ 0, 1, 2 ].includes( command.answer )
		) throw Error( "Stale party join answer" );
		// 63CEAE arms 10000ms; 63C340 sends no-reply (2) when it elapses.
		const answer = now >= state.request.expires ? PARTY_JOIN_NO_REPLY : command.answer;
		u( command.a, 4 );
		u( command.b, 4 );
		u( answer, 1 );
		return {
			state: { ...state, request: null },
			frame: { opcode: PARTY_JOIN_ANSWER_OPCODE, payload: Uint8Array.from( bytes ) }
		};
	}
	if ( state.pending ) throw Error( "Party matching request pending" );
	let opcode: number, pending: PartyMatching["pending"];
	if ( command.kind === "party-match-page" ) {
		u( command.page, 1 );
		opcode = 0x7588;
		pending = "page";
	} else if ( command.kind === "party-match-join" ) {
		if ( !state.rows.some( r => r.id === command.id ) ) throw Error( "Missing party listing" );
		u( command.id, 4 );
		opcode = 0x75bf;
		pending = "join";
	} else if ( command.kind === "party-match-delete" ) {
		if ( !state.own ) throw Error( "No owned party listing" );
		u( state.own.id, 4 );
		opcode = 0x7535;
		pending = "delete";
	} else if ( command.kind === "party-match-search" ) {
		// A search commits in the worker (one answer over the rows);
		// it composes no frame, so reaching the composer is a bug.
		throw Error( "Party matching search sends no request" );
	} else if ( command.kind === "party-match-card" || command.kind === "party-match-card-close" ) {
		throw Error( "The member card composes through partyMatchCardRequest" );
	} else {
		const r = command.registration, modify = command.kind === "party-match-modify";
		if ( modify ? !state.own : !!state.own ) throw Error( "Party registration ownership mismatch" );
		if (
			r.type & ~7 || r.purpose > 3 || r.min < 1 || r.max > levelCap || r.min > r.max || !r.title.length ||
			r.title.length > 50
		) throw Error( "Invalid party registration" );
		u( modify ? state.own!.id : 0, 4 );
		u( r.party, 4 );
		u( r.type, 1 );
		u( r.purpose, 1 );
		u( r.min, 1 );
		u( r.max, 1 );
		bytes.push( r.title.length, 0 );
		for ( let i = 0; i < r.title.length; i++ ) {
			const c = r.title.charCodeAt( i );
			bytes.push( c & 255, c >>> 8 );
		}
		opcode = modify ? 0x73dc : 0x76ff;
		pending = modify ? "modify" : "register";
	}
	return {
		state: {
			...state,
			pending,
			result: null,
			...(command.kind === "party-match-join" ?
				{ joining: { name: state.rows.find( r => r.id === command.id )!.name, since: now } } :
				{})
		},
		frame: { opcode, payload: Uint8Array.from( bytes ) }
	};
}
// 75E5E0 / 75DC40 / 75EA70: decode completely before committing any state.
/*
================
partyMatchPacket
================
*/
export function partyMatchPacket(
	state: PartyMatching,
	frame: WireFrame,
	localName = "",
	now = 0,
	local: PartyMatchLocal = { race: 0, members: 1 }
): PartyMatching | null {
	const op = frame.opcode;
	if ( ![ 0xb588, 0xb5bf, 0xb6ff, 0xb3dc, 0xb535, 0x75bf ].includes( op ) ) return null;
	const p = frame.payload, v = viewOf( p );
	let at = 0;
	const u = ( n: number ) => {
		if ( at + n > p.length ) throw Error( "Truncated party matching packet" );
		const x = n === 1 ? p[at]! : n === 2 ? v.getUint16( at, true ) : v.getUint32( at, true );
		at += n;
		return x;
	};
	const str = ( wide: boolean ) => {
		const n = u( 2 ) * (wide ? 2 : 1);
		if ( n > 8192 || at + n > p.length ) throw Error( "Invalid matching string" );
		const s = new TextDecoder( wide ? "utf-16le" : "windows-1252", { fatal: true } ).decode(
			p.subarray( at, at + n )
		);
		at += n;
		return s;
	};
	const registration = (): PartyRegistration => {
		const id = u( 4 ),
			party = u( 4 ),
			type = u( 1 ),
			purpose = u( 1 ),
			min = u( 1 ),
			max = u( 1 ),
			title = str( true );
		if ( !id ) throw Error( "Missing party registration identity" );
		return { id, party, type, purpose, min, max, title };
	};
	let next: PartyMatching;
	if ( op === 0x75bf ) {
		const a = u( 4 ),
			b = u( 4 ),
			native7c0 = u( 4 ),
			primary = u( 4 ),
			secondary = u( 4 ),
			flags = u( 1 ),
			decoded = readPartyMember( p, at );
		at = decoded.end;
		if ( !a || !b ) throw Error( "Invalid join correlation" );
		next = {
			...state,
			request: {
				expires: now + PARTY_JOIN_TIMEOUT_MS,
				a,
				b,
				native7c0,
				primary,
				secondary,
				flags,
				member: decoded.member
			}
		};
	} else {
		const flag = u( 1 );
		if ( flag !== 1 && flag !== 2 ) throw Error( "Invalid matching status" );
		const expected = op === 0xb588 ?
			"page" :
			op === 0xb5bf ?
			"join" :
			op === 0xb6ff ?
			"register" :
			op === 0xb3dc ?
			"modify" :
			"delete";
		const pending = state.pending === expected ? null : state.pending;
		if ( flag === 2 || op === 0xb5bf ) {
			const result = u( 1 );
			if ( flag === 1 && result > 2 ) throw Error( "Invalid join result" );
			next = {
				...state,
				pending,
				result,
				joining: op === 0xb5bf ? null : state.joining,
				auto: op === 0xb5bf && flag === 1 && result === 1 ? [] : state.auto
			};
		} else if ( op === 0xb535 ) {
			const id = u( 4 );
			next = {
				...state,
				pending,
				own: state.own?.id === id ? null : state.own,
				rows: state.rows.filter( r => r.id !== id ),
				result: null
			};
		} else if ( op === 0xb6ff || op === 0xb3dc ) {
			// PartyMatchManager_SetOwnRecord (80E6B0) builds the listing from the
			// reply plus the local name, race and party size, and
			// CIFPartyMatch_RebuildRows (636CE0) shows it at once: a new listing
			// never waits for the next page request.
			const own = registration(),
				row: PartyListing = { ...own, name: localName, race: local.race, members: local.members };
			next = {
				...state,
				pending,
				own,
				rows: state.rows.some( r => r.id === own.id ) ?
					state.rows.map( r => r.id === own.id ? { ...r, ...own } : r ) :
					[ row, ...state.rows ],
				result: null
			};
		} else {
			const page = u( 1 ), pages = u( 1 ), count = u( 1 ), rows: PartyListing[] = [], ids = new Set<number>();
			for ( let i = 0; i < count; i++ ) {
				const id = u( 4 ),
					party = u( 4 ),
					name = str( false ),
					race = u( 1 ),
					members = u( 1 ),
					type = u( 1 ),
					purpose = u( 1 ),
					min = u( 1 ),
					max = u( 1 ),
					title = str( true );
				if ( !id || ids.has( id ) ) throw Error( "Duplicate matching entry" );
				ids.add( id );
				rows.push( { id, party, name, race, members, type, purpose, min, max, title } );
			}
			next = {
				...state,
				page,
				pages,
				rows,
				pending,
				// A page shows one slice of the board: it can reveal the own
				// listing (after a relog) but never retire it; only 0xB535 does.
				own: (localName ? rows.find( r => r.name === localName ) : undefined) ?? state.own,
				result: null
			};
		}
	}
	if ( at !== p.length ) throw Error( "Trailing matching bytes" );
	return next;
}

/*
================
partyMatchAckNotice

The join-answer line a 0xB5BF answer raises (handler 75EBD0):
detail 1 the completed-match centre banner (67D030), detail 0 the
refusal and detail 2 the no-reply guide lines (67A600, type 4). An outer-2
answer raises the category-2 table in gameplay instead, and other
opcodes raise nothing here.
================
*/
export function partyMatchAckNotice( opcode: number, detail: number | undefined ): SystemNotice | null {
	if ( opcode !== PARTY_JOIN_ACK_OPCODE ) return null;
	if ( detail === 1 ) {
		return { key: "UIIT_MSG_PARTYMATCH_JOIN_COMPLETE_MASTER", value: 0, banner: true, bannerOnly: true };
	}
	if ( detail === 0 ) return { key: "UIIT_MSG_PARTYERR_CREATE_PARTY_REFUSED", value: 0, nativeType: 4 };
	if ( detail === 2 ) return { key: "UIIT_MSG_PARTYMATCH_JOIN_NOREPLY", value: 0, nativeType: 4 };
	return { key: "UIIT_MSG_PARTYMATCH_JOIN_NOREPLY", value: 0 };
}

/*
================
partyIsFull

CCharacterDependentData_IsPartyFull (818820), the fact the 6356A0
register guard's last arm and the 634DC9 latch watcher both read.
The query compares the whole option word [data+0x20], not a bit:
word 0 fills at 4 members, word 1 (EXP share) at 8, and any other
word (4 and 5 carry the join-anyone bit) is never full. The port
compares with >= because the server caps the roster at the same
bound, so the two readings agree everywhere the roster can sit.
================
*/
export function partyIsFull( members: number, options: number ): boolean {
	return options === 0 && members >= 4 || options === 1 && members >= 8;
}

/*
================
partyMatchRegisterNotice

The party-match window's own register validator (6356A0): it prints a
type-4 line and sends nothing, or falls through and composes the
request. First match prints, in the native order - already listed,
partyless below level 5, in a party but not its master, master of a
full party. Two of its keys also exist as server bytes (0x1B, 0x08)
for the races this pre-send check cannot see; the port keeps both
lanes, never aligned, and JOIN_ERROR_PARTY has no server byte at all.
================
*/
export function partyMatchRegisterNotice( facts: {
	readonly listed: boolean;
	readonly inParty: boolean;
	readonly master: boolean;
	readonly partyFull: boolean;
	readonly level: number;
} ): SystemNotice | null {
	if ( facts.listed ) return { key: "UIIT_MSG_PARTYMATCH_RECORD_ERROR_AGAIN", value: 0, nativeType: 4 };
	if ( !facts.inParty && facts.level < 5 ) {
		return { key: "UIIT_MSG_PARTYMATCH_JOIN_ERROR_LEVEL", value: 0, nativeType: 4 };
	}
	if ( facts.inParty && !facts.master ) {
		return { key: "UIIT_MSG_PARTYMATCH_JOIN_ERROR_PARTY", value: 0, nativeType: 4 };
	}
	if ( facts.inParty && facts.partyFull ) {
		return { key: "UIIT_MSG_PARTYERR_ALREADY_FULL", value: 0, nativeType: 4 };
	}
	return null;
}

/*
================
partyMatchCompletionNotice

The completion the register (75E3A0 @75E455) and modify (75E4D0
@75E566) success bytes raise: a centre banner alone (67D030), no
guide line. The delete answer's banner runs through
partyMatchDeleteNotice - its wording depends on the party's past.
================
*/
export function partyMatchCompletionNotice( opcode: number ): SystemNotice | null {
	if ( opcode === PARTY_REGISTER_ACK_OPCODE ) {
		return {
			key: "UIIT_MSG_PARTYMATCH_RECORD_COMPLETE",
			value: 0,
			notificationBanner: true,
			bannerOnly: true
		};
	}
	if ( opcode === PARTY_MODIFY_ACK_OPCODE ) {
		return {
			key: "UIIT_MSG_PARTYMATCH_MODIFY_COMPLETE",
			value: 0,
			notificationBanner: true,
			bannerOnly: true
		};
	}
	return null;
}

/*
================
partyMatchDeleteNotice

The delete success banner (75B220 @75B32B): a party that filled at
any moment while the listing stood (flag data_cea6e0, set by the
634DC9 watcher) names the complete2 wording; the print consumes it.
================
*/
export function partyMatchDeleteNotice( partyWasFull: boolean ): SystemNotice {
	return {
		key: partyWasFull ? "UIIT_MSG_PARTYMATCH_DELETE_COMPLETE2" : "UIIT_MSG_PARTYMATCH_DELETE_COMPLETE",
		value: 0,
		notificationBanner: true,
		bannerOnly: true
	};
}

/*
================
partyMatchAutoNotice

While the auto-match session lives (75EBD0), every join answer that
is not an acceptance reports the chain at type 4: candidates remain
-> AUTO_PROGRESS; the chain spent -> AUTO_FAILURE, and the session
closes. On a refused answer the mapped category-2 error prints
first; this line follows it, never replaces it. An acceptance
prints neither (the completion banner stands).
================
*/
export function partyMatchAutoNotice( facts: {
	readonly sessionOpen: boolean;
	readonly accepted: boolean;
	readonly candidatesRemain: boolean;
} ): SystemNotice | null {
	if ( !facts.sessionOpen || facts.accepted ) return null;
	return {
		key: facts.candidatesRemain ? "UIIT_MSG_PARTYMATCH_AUTO_PROGRESS" : "UIIT_MSG_PARTYMATCH_AUTO_FAILURE",
		value: 0,
		nativeType: 4
	};
}

/*
================
partyMatchAutoStartNotice

The line a round opens with: the candidate collector
(CIFPartyMatchAuto_CollectCandidates 63B130) sends its first
candidate and then prints AUTO_PROGRESS at type 4 (63B383 ->
63B3A0), before any join answer exists - a sent round announces
itself, where an empty one prints PSEARCH_NORESULT instead. The
port's answer path could only report the chain from the first
answer on, so a round started silently (#2628).
================
*/
export function partyMatchAutoStartNotice(): SystemNotice {
	return { key: "UIIT_MSG_PARTYMATCH_AUTO_PROGRESS", value: 0, nativeType: 4 };
}

/*
================
partyMatchNoResultNotice

The empty-collection line (63B130 @63B327, 637CF0 @637FC3): an auto
round with nobody to ask, and a committed search whose filtered
list is empty, both print it once at type 4.
================
*/
export function partyMatchNoResultNotice(): SystemNotice {
	return { key: "UIIT_MSG_PARTYMATCH_PSEARCH_NORESULT", value: 0, nativeType: 4 };
}
// 637CF0 uses exact name equality and inclusive overlapping level intervals.
// What a party gathers for, by its purpose number: hunting, quest, trade and
// thief. The last one, "all", only searches.
export const PARTY_PURPOSE_KEYS = [
	"UIIT_CTL_PARTYMATCH_PSEARCH_OBJECTCOMBAT",
	"UIIT_STT_QUEST",
	"UIIT_CTL_PARTYMATCH_PSEARCH_FIND_OBJECTTRADER",
	"UIIT_CTL_PARTYMATCH_PSEARCH_FIND_OBJECTTHIEF",
	"UIIT_CTL_PARTYMATCH_PSEARCH_OBJECTALL"
] as const;

/*
================
partySearchState

Keep the editable range separate from the last submitted search. Party
registration and the empty upper bound both use the published shard cap.
================
*/
export function partySearchState( cap: number = NATIVE_LEVEL_CAP ) {
	const draft = { name: "", purpose: 4, min: "1", max: String( cap ) };
	let filter = { name: "", purpose: 4, min: 1, max: cap };
	return {
		cap,
		draft,
		filter: () => filter,
		commit() {
			const min = Math.max( 1, Number( draft.min ) || 1 );
			const max = Math.min( cap, Number( draft.max ) || cap );
			if ( min > max ) return null;
			filter = { ...draft, min, max };
			draft.min = String( min );
			draft.max = String( max );
			return filter;
		}
	};
}

/*
================
partyMatchRows
================
*/
export function partyMatchRows(
	rows: readonly PartyListing[],
	filter: { name: string; purpose: number; min: number; max: number; },
	sort: keyof PartyListing = "id",
	descending = false,
	currentPartyName = ""
): PartyListing[] {
	// 636CE0 fills slot 0 from the own registration (PartyMatchManager +0x08)
	// on every refresh, whatever the page or search, and skips it below.
	// Port-only, not native: a party member passes their leader's name too.
	return rows.filter( r =>
		(!!currentPartyName && r.name === currentPartyName) ||
		(!filter.name || r.name === filter.name) && (filter.purpose === 4 || r.purpose === filter.purpose) &&
			r.min <= filter.max && r.max >= filter.min
	).sort( ( a, b ) => {
		const pinned = Number( b.name === currentPartyName ) - Number( a.name === currentPartyName );
		if ( currentPartyName && pinned ) return pinned;
		const x = a[sort], y = b[sort];
		return (x < y ? -1 : x > y ? 1 : 0) * (descending ? -1 : 1);
	} );
}

// 63B130: native walks the current filtered/sorted candidates, limits ten,
// compares all three option bits, race (2=all), purpose and own level.
/*
================
partyAutoCandidates
================
*/
export function partyAutoCandidates(
	rows: readonly PartyListing[],
	purpose: number,
	race: number,
	type: number,
	level: number
): number[] {
	return rows.filter( r =>
		r.purpose === purpose && (race === 2 || r.race === race) && r.type === type && r.min <= level && r.max >= level
	).slice( 0, 10 ).map( r => r.id );
}

/*
================
partyCharacterCountries
================
*/
export function partyCharacterCountries( value: unknown ): Readonly<Record<number, number>> {
	const v = value as { format?: unknown; rows?: unknown; };
	if ( v?.format !== "sro-chardata-country" || !Array.isArray( v.rows ) ) {
		throw Error( "Invalid character country catalog" );
	}
	const out: Record<number, number> = {};
	for ( const row of v.rows ) {
		if ( typeof row !== "string" || !/^\d+\t\d+$/.test( row ) ) throw Error( "Invalid character country row" );
		const [id, country] = row.split( "\t" ).map( Number );
		if ( !id || country === undefined || country > 255 || id in out ) {
			throw Error( "Invalid character country identity" );
		}
		out[id] = country;
	}
	return out;
}

// JOB_SUIT_SLOT is the equipment socket of the job suit.
export const JOB_SUIT_SLOT = 8;
// 856920 reads active class +4F5; 868D00 derives it from the job suit.
// CICUser+782 job membership is a different field and must not gate this form.
/*
================
partyActiveJob
================
*/
export function partyActiveJob( inventory: readonly { readonly slot: number; readonly typeFlags: number; }[] ): number {
	const flags = inventory.find( row => row.slot === JOB_SUIT_SLOT )?.typeFlags ?? 0, job = flags >>> 11;
	return (flags & 0x7fe) === 0x3ac && job >= 1 && job <= 3 ? job : NO_JOB_CLASS;
}
// 63C010 / server 5BF240: only registration and modification use this matrix.
/*
================
partyPurposeAllowed
================
*/
export function partyPurposeAllowed( job: number, purpose: number ): boolean {
	if ( !Number.isInteger( purpose ) || purpose < 0 || purpose > 3 ) return false;
	return job === 1 || job === 3 ? purpose === 2 : job === 2 ? purpose === 3 : job === 4 ? purpose < 2 : false;
}
/*
================
partyDefaultPurpose
================
*/
export function partyDefaultPurpose( job: number ): number {
	return job === 2 ? 3 : job === 1 || job === 3 ? 2 : 0;
}

// The record form's title box and the register/modify frame both hold 50
// characters (the form setup gives edit 0x31 a 0x32 limit at 63C2F9, right
// after 63BE00 fills the default), so a longer localised default is cut to fit.
export const PARTY_TITLE_MAX_LENGTH = 50;
// 63BE00 indexes its default table with the purpose radio (this+0x7C4):
// Hunting, Quest, Trader, Thief. The catalogue numbers do not follow that
// order: DEFAULT2 is the trader's, DEFAULT3 the quest's.
const PARTY_DEFAULT_TITLE_KEYS = [
	"UIIT_MSG_PARTYMATCH_RECORD_DEFAULT1",
	"UIIT_MSG_PARTYMATCH_RECORD_DEFAULT3",
	"UIIT_MSG_PARTYMATCH_RECORD_DEFAULT2",
	"UIIT_MSG_PARTYMATCH_RECORD_DEFAULT4"
] as const;
/*
================
partyDefaultTitleKey

The default title of each purpose, in the radio's order. Purpose 0 (the
jobless default) stands in for an out-of-range byte, which the radio and
partyPurposeAllowed never produce.
================
*/
export function partyDefaultTitleKey( purpose: number ): string {
	return PARTY_DEFAULT_TITLE_KEYS[purpose] ?? PARTY_DEFAULT_TITLE_KEYS[0]!;
}
/*
================
partyFormTitle

What 63BE00 leaves in the title box for `current` and `purpose`: an empty box,
or one still holding any of the four defaults, becomes the selected purpose's
default; a title the player typed is never replaced. The comparison uses the
same 50-character cut the box applies, so a cut default still counts as one.
================
*/
export function partyFormTitle(
	current: string,
	purpose: number,
	strings: Readonly<Record<string, string>>
): string {
	const title = ( key: string ) => (strings[key] ?? "").slice( 0, PARTY_TITLE_MAX_LENGTH );
	if ( !current.length || PARTY_DEFAULT_TITLE_KEYS.some( key => title( key ) === current ) ) {
		return title( partyDefaultTitleKey( purpose ) );
	}
	return current;
}

/*
================
PartyMatchLocal

The local facts PartyMatchManager_SetOwnRecord (80E6B0) adds to a listing:
the player's race (country byte) and the party size, 1 outside a party.
================
*/
export interface PartyMatchLocal {
	readonly race: number;
	readonly members: number;
}

/*
================
partyMatchButtons

CIFPartyMatch_RefreshButtons (634A10), control by control:
  0x0F join, 0x11 auto: no own listing, outside a party, level >= 1, rows shown
  0x10 whisper: rows shown
  0x12 form: no own listing, and either outside a party at level >= 5 or the
       leader (SPartyData_IsLocalLeader) of a party that is not full
       (CCharacterDependentData_IsPartyFull: 4 members, 8 with EXP share)
  0x13 modify, 0x14 delete: an own listing registered under the local name
================
*/
export function partyMatchButtons( input: {
	readonly own: PartyRegistration | null;
	readonly ownName: string;
	readonly localName: string;
	readonly inParty: boolean;
	readonly leader: boolean;
	readonly members: number;
	readonly options: number;
	readonly level: number;
	readonly rows: number;
} ): Readonly<Record<15 | 16 | 17 | 18 | 19 | 20, boolean>> {
	const full = partyIsFull( input.members, input.options ),
		open = !input.own && !input.inParty && input.level >= 1 && input.rows > 0,
		form = !input.own &&
			(!input.inParty && input.level >= 5 || input.inParty && input.leader && !full),
		owned = !!input.own && input.ownName === input.localName;
	return { 15: open, 16: input.rows > 0, 17: open, 18: form, 19: owned, 20: owned };
}

/*
================
partyMatchCardRequest

Port-only, not native (SRO_V1696_SOCIAL). The v1.696 right-click on a
listing (CIFPartyMatchSlot sends 0x706F {u32 listing}) on the port's own
number. It is independent of the native request latch: the card only
reads, and a newer right-click replaces an unanswered one. Closing keeps
the unanswered count: those replies still arrive.
================
*/
export function partyMatchCardRequest(
	state: PartyMatching,
	command: Extract<PartyMatchCommand, { kind: "party-match-card" | "party-match-card-close"; }>
): { state: PartyMatching; frame: WireFrame | null; } {
	if ( command.kind === "party-match-card-close" ) return { state: { ...state, card: null }, frame: null };
	const id = command.id;
	if ( !Number.isInteger( id ) || id <= 0 || id > U32_MAX || !state.rows.some( row => row.id === id ) ) {
		throw Error( "Missing party listing" );
	}
	const payload = new Uint8Array( 4 );
	viewOf( payload ).setUint32( 0, id, true );
	return {
		state: { ...state, card: { listing: id, members: null }, cardUnanswered: (state.cardUnanswered ?? 0) + 1 },
		frame: { opcode: PARTY_MATCH_MEMBERS_REQUEST_OPCODE, payload }
	};
}

/*
================
partyMatchCardPacket

The member card reply: u8 1, u8 count and count member records (the
0x35D6 roster record, as v1.696's parser 0xcb4fe0 reads), or u8 2 and a
u16 code. A reply nobody waits for is dropped; a refusal closes the
card. Decodes completely before committing.

The server answers each request once, in order, on the one connection,
so while older requests are unanswered a reply is theirs: it only
lowers the count, and a stale member list never fills a newer card.
================
*/
export function partyMatchCardPacket( state: PartyMatching, frame: WireFrame ): PartyMatching | null {
	if ( frame.opcode !== PARTY_MATCH_MEMBERS_REPLY_OPCODE ) return null;
	const p = frame.payload;
	if ( !p.length ) throw Error( "Truncated party member card" );
	const refused = p[0] === MEMBERS_REFUSED;
	if ( refused && p.length !== 3 ) throw Error( "Invalid party member card refusal" );
	const members = refused ? null : readCardMembers( p );
	const unanswered = Math.max( 0, (state.cardUnanswered ?? 0) - 1 );
	const answered = unanswered === (state.cardUnanswered ?? 0) ? state : { ...state, cardUnanswered: unanswered };
	if ( unanswered > 0 || !state.card ) return answered;
	if ( !members ) return { ...answered, card: null };
	if ( state.card.members ) return answered;
	return { ...answered, card: { listing: state.card.listing, members } };
}

/*
================
readCardMembers

The listed reply's members: u8 1, u8 count, count member records.
================
*/
function readCardMembers( p: Uint8Array ): PartyMember[] {
	if ( p[0] !== MEMBERS_LISTED || p.length < 2 ) throw Error( "Invalid party member card" );
	const count = p[1]!, members: PartyMember[] = [];
	if ( count > PARTY_MATCH_CARD_ROWS ) throw Error( "Invalid party member card count" );
	let at = 2;
	for ( let i = 0; i < count; i++ ) {
		const decoded = readPublicCardMember( p, at );
		members.push( decoded.member );
		at = decoded.end;
	}
	if ( at !== p.length ) throw Error( "Trailing party member card bytes" );
	return members;
}
