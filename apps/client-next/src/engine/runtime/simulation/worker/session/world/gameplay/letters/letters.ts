/*
===========================================================================

letters.ts - the mailbox, an arriving letter and the open read window

The worker owner of the letter lane (wire: foundation/gameplay/letters.ts).
It keeps the mailbox the server seeds at world entry (0xB3CD) and patches
with 0x3F9A case 8 and the delete answer, each letter's body once a read
fetched it (8277D0 stores it and marks the letter read), and which letter
the read window shows (607830).

The original asks for the mailbox (0x73CD) only when the panel opens
before any seed arrived (605BB0); the port's server seeds it at every
world entry, so the request is never needed.

An arrival also lights the LetterAlarmGuide, the main frame's letter
indicator, until the mailbox is viewed (69D400; case 8 of 760FB0). The
owner keeps the light; the UI draws it and reports the view.

The wire names a letter by its place in the list, and the server erases a
row as soon as it reads the request. So while an erase is unanswered the
places here are not the server's: later reads and deletes wait for the
answer (port-only; the original's box keeps the place it was opened with,
607920, and sends it).

Notices are returned to the composer, which owns the notice list: the
send confirmation and an unknown letter in the notice window (67D030),
error codes as notice 0x14/code.

The group send (0x7600, the write window's guild and union modes) is
sent from here too; its answer (0xB600) banners like the single send,
SENDERR when every letter failed, and names each full box in chat.
The count sent is kept for that answer's verdict.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import { constantNativeNotice } from "@/engine/foundation/gameplay/native-notice";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import {
	decodeGroupLetterSendResult,
	decodeLetterDeleteResult,
	decodeLetterEvent,
	decodeLetterList,
	decodeLetterReadResult,
	decodeLetterSendResult,
	GROUP_LETTER_SEND_RESULT_OPCODE,
	groupLetterSend,
	LETTER_DELETE_RESULT_OPCODE,
	LETTER_EVENT_OPCODE,
	LETTER_LIST_OPCODE,
	LETTER_NOTICE_CATEGORY,
	LETTER_READ_RESULT_OPCODE,
	LETTER_SEND_RESULT_OPCODE,
	letterDelete,
	letterRead,
	letterSend,
	type LettersState,
	type MailboxLetter
} from "@/engine/foundation/gameplay/letters";

// The chat channel the failed-delivery lines land on (the system chat
// the friend lane's lines also use).
const SYSTEM_CHAT_CHANNEL = 0;

// The server answers a refused delete with nothing. After this long the
// requests waiting behind it are given up (the chat's own deadline).
const DELETE_ANSWER_TIMEOUT_MS = 10_000;

/*
================
HeldRequest

A read or delete waiting for the standing delete's answer.
================
*/
interface HeldRequest {
	readonly kind: "read" | "delete";
	readonly id: number;
}

/*
================
LettersReceipt

What one frame did: whether this owner took it, and its notices.
================
*/
export interface LettersReceipt {
	readonly handled: boolean;
	readonly notices: readonly SystemNotice[];
}

/*
================
windowNotice

A text in the notice window (67D030).
================
*/
function windowNotice( key: string ): SystemNotice {
	return { key, value: 0, notificationBanner: true, bannerOnly: true };
}

/*
================
codeNotices

Notice 0x14/code; the codes the original shows nothing for give none.
================
*/
function codeNotices( code: number ): readonly SystemNotice[] {
	const notice = constantNativeNotice( LETTER_NOTICE_CATEGORY, code );
	return notice ? [ notice ] : [];
}

/*
================
createLetters
================
*/
export function createLetters( send: ( frame: WireFrame ) => void ) {
	let rows: readonly MailboxLetter[] = [], reading = -1, alarm = false;
	// Not reset: a click on a letter of the last mailbox then finds nothing.
	let nextId = 0;
	// The delete the server has not answered, and what waits behind it.
	let deleting: { readonly id: number; readonly deadline: number; } | null = null;
	let held: readonly HeldRequest[] = [];
	// How many recipients the standing group send carried: 76C200 compares
	// the failed count against it to choose SENDOK from SENDERR.
	let groupSent = 0;

	/*
	================
	release
	================
	*/
	function release() {
		deleting = null;
		held = [];
	}
	/*
	================
	read

	609B50: a letter whose body is already here opens at once; any other
	is fetched, and the answer opens it.
	================
	*/
	function read( id: number ) {
		const index = rows.findIndex( row => row.id === id );
		if ( index < 0 ) return;
		if ( rows[index]!.body !== null ) {
			reading = index;
			return;
		}
		if ( deleting ) held = [ ...held, { kind: "read", id } ];
		else send( letterRead( index ) );
	}
	/*
	================
	remove

	Sent after the confirm box (605C50); the answer erases the row.
	================
	*/
	function remove( id: number, now: number ) {
		const index = rows.findIndex( row => row.id === id );
		if ( index < 0 || deleting?.id === id ) return;
		if ( deleting ) {
			held = [ ...held, { kind: "delete", id } ];
			return;
		}
		send( letterDelete( index ) );
		deleting = { id, deadline: now + DELETE_ANSWER_TIMEOUT_MS };
	}
	/*
	================
	answered

	The delete was answered, so the places agree again: what waited is sent,
	up to and including the next delete.
	================
	*/
	function answered( now: number ) {
		const waiting = held;
		release();
		for ( const request of waiting ) {
			if ( request.kind === "read" ) read( request.id );
			else remove( request.id, now );
		}
	}

	return {
		/*
		================
		reset

		A character change or session end forgets the mailbox; the next
		world entry seeds it again.
		================
		*/
		reset() {
			rows = [];
			reading = -1;
			alarm = false;
			groupSent = 0;
			release();
		},
		/*
		================
		state
		================
		*/
		state(): LettersState {
			return { rows, reading, alarm };
		},
		/*
		================
		view

		The mailbox window came on screen: the LetterAlarmGuide goes out
		(69D400 with 0, from the show paths at 605BEB and 60C08D). Reading
		or deleting a letter does not put it out; only the view does.
		================
		*/
		view() {
			alarm = false;
		},
		/*
		================
		send

		Sends a letter, or answers the write window's own refusal (60D270):
		an empty receiver first, then an empty body, then a job alias
		(704730).
		================
		*/
		send( receiver: string, body: string ): readonly SystemNotice[] {
			if ( !receiver.trim() ) return [ windowNotice( "UIIT_MSG_LETTERERR_IDWRITE" ) ];
			if ( !body ) return [ windowNotice( "UIIT_MSG_LETTERERR_MESSAGEWRITE" ) ];
			// 704730: a job alias (its leading '*') is refused, unsent,
			// with a guide line (67A600), not the window's banner.
			if ( receiver.startsWith( "*" ) ) return [ { key: "UIIT_MSG_MEMO_NOTUSE_JOB", value: 0 } ];
			const frame = letterSend( receiver, body );
			if ( frame ) send( frame );
			return [];
		},
		/*
		================
		sendGroup

		Sends a group letter (the write window's guild and union modes,
		607B80 into 704EB0), or answers the window's own refusal: an empty
		body is refused unsent (60D270), as for a single letter. The count
		sent is kept for the answer's verdict (76C200).
		================
		*/
		sendGroup( kind: number, names: readonly string[], body: string ): readonly SystemNotice[] {
			if ( !body ) return [ windowNotice( "UIIT_MSG_LETTERERR_MESSAGEWRITE" ) ];
			const frame = groupLetterSend( kind, names, body );
			if ( !frame ) return [];
			groupSent = names.length;
			send( frame );
			return [];
		},
		read,
		/*
		================
		close
		================
		*/
		close() {
			reading = -1;
		},
		remove,
		/*
		================
		step

		A delete nobody answers was refused. What waited behind it is given
		up, not sent: a late answer would move the places again.
		================
		*/
		step( now: number ) {
			if ( deleting && now >= deleting.deadline ) release();
		},
		/*
		================
		receive
		================
		*/
		receive( frame: WireFrame, now: number ): LettersReceipt {
			const p = frame.payload;
			if ( frame.opcode === LETTER_LIST_OPCODE ) {
				const list = decodeLetterList( p );
				if ( "code" in list ) return { handled: true, notices: codeNotices( list.code ) };
				rows = list.map( row => ({ ...row, id: nextId++ }) );
				reading = -1;
				release();
				return { handled: true, notices: [] };
			}
			if ( frame.opcode === LETTER_EVENT_OPCODE ) {
				const event = decodeLetterEvent( p );
				// Cases 2, 3 and 4 are the friend lane's.
				if ( !event ) return { handled: false, notices: [] };
				if ( event.kind === "unknown" ) {
					return { handled: true, notices: [ windowNotice( "UIIT_MSG_LETTERERR_UNKNOWNLETTER" ) ] };
				}
				// 0x7612CD: the row joins the mailbox and, while the
				// mailbox window is not on screen, the LetterAlarmGuide
				// lights (69D400 with 1). The port keeps the light as
				// state; the UI draws it only while the mailbox is not
				// being viewed and reports the view back (view()).
				rows = [ ...rows, { ...event.row, id: nextId++ } ];
				alarm = true;
				return { handled: true, notices: [] };
			}
			if ( frame.opcode === LETTER_SEND_RESULT_OPCODE ) {
				const result = decodeLetterSendResult( p );
				if ( result.kind === "code" ) return { handled: true, notices: codeNotices( result.code ) };
				return { handled: true, notices: [ windowNotice( "UIIT_MSG_LETTER_SENDOK" ) ] };
			}
			if ( frame.opcode === GROUP_LETTER_SEND_RESULT_OPCODE ) {
				const result = decodeGroupLetterSendResult( p );
				if ( result.kind === "code" ) return { handled: true, notices: codeNotices( result.code ) };
				// 76C200: every failed name gets its system chat line; the
				// banner is SENDERR only when every sent letter failed.
				const notices: SystemNotice[] = result.failed.map( ( name ) => ({
					key: "UIIT_MSG_LETTERERR_GUILD_FULLLETTERBOX",
					value: 0,
					arguments: [ name ],
					formatKinds: [ "s" ],
					nativeType: SYSTEM_CHAT_CHANNEL
				}) );
				const allFailed = result.failed.length > 0 && result.failed.length === groupSent;
				notices.push( windowNotice( allFailed ? "UIIT_MSG_LETTERERR_SENDERR" : "UIIT_MSG_LETTER_SENDOK" ) );
				return { handled: true, notices };
			}
			if ( frame.opcode === LETTER_READ_RESULT_OPCODE ) {
				const result = decodeLetterReadResult( p );
				if ( result.kind === "code" ) return { handled: true, notices: codeNotices( result.code ) };
				if ( !rows[result.index] ) return { handled: true, notices: [] };
				rows = rows.map( ( row, i ) =>
					i === result.index ? { ...row, read: true, body: result.body ?? "" } : row
				);
				reading = result.index;
				return { handled: true, notices: [] };
			}
			if ( frame.opcode === LETTER_DELETE_RESULT_OPCODE ) {
				const index = decodeLetterDeleteResult( p );
				if ( index !== null && rows[index] ) {
					rows = rows.filter( ( _, i ) => i !== index );
					// The read window shows a row by index: the erased one closes
					// it, a later one moves up with the list.
					if ( reading === index ) reading = -1;
					else if ( reading > index ) reading--;
				}
				answered( now );
				return { handled: true, notices: [] };
			}
			return { handled: false, notices: [] };
		}
	};
}
