/*
===========================================================================

net-journal.ts - the transport's frame journals: bug reports and incidents

Two records of the frames the network owner (network.ts) sent and
received, opcodes and sizes only: no payload ever enters either. The
bug-report journal is taken about once a second (take); the incident
ring keeps the last INCIDENT_JOURNAL_ROWS frames for a failure report
(recent), because a failure would find at most one second in the other.

===========================================================================
*/
import {
	INCIDENT_JOURNAL_AGE_MS,
	INCIDENT_JOURNAL_ROWS,
	NET_JOURNAL_FIELDS,
	NET_JOURNAL_GAP
} from "@/engine/contracts/network";
// The bug-report journal holds at most this many frames between takes.
const NET_JOURNAL_RECORDS = 4096;
// A record's fields: wall time (ms), direction, opcode, bytes. A gap record
// keeps its dropped-frame count in the bytes field.
const FIELD_TIME = 0;
const FIELD_DIRECTION = 1;
const FIELD_OPCODE = 2;
const FIELD_BYTES = 3;

/*
================
createNetJournal
================
*/
export function createNetJournal() {
	const journal = new Float64Array( NET_JOURNAL_RECORDS * NET_JOURNAL_FIELDS );
	const recent = new Float64Array( INCIDENT_JOURNAL_ROWS * NET_JOURNAL_FIELDS );
	let journalCount = 0, recentNext = 0, recentCount = 0;
	/*
	================
	dropOlderHalf

	A full journal drops its older half: takes happen about once a second,
	so this only bounds a stalled consumer. The drop is never silent: a gap
	record (NET_JOURNAL_GAP) stands in for the dropped frames with their
	count, so a hole cannot read as "nothing was sent".
	================
	*/
	function dropOlderHalf() {
		const keep = (NET_JOURNAL_RECORDS >> 1) - 1, dropped = NET_JOURNAL_RECORDS - keep;
		const earlierGap = journal[FIELD_DIRECTION] === NET_JOURNAL_GAP ? journal[FIELD_BYTES]! - 1 : 0;
		const lastDroppedAt = journal[(dropped - 1) * NET_JOURNAL_FIELDS + FIELD_TIME]!;
		journal.copyWithin( NET_JOURNAL_FIELDS, dropped * NET_JOURNAL_FIELDS );
		journal[FIELD_TIME] = lastDroppedAt;
		journal[FIELD_DIRECTION] = NET_JOURNAL_GAP;
		journal[FIELD_OPCODE] = 0;
		journal[FIELD_BYTES] = dropped + earlierGap;
		journalCount = keep + 1;
	}
	return {
		/*
		================
		note

		Journals one frame in both records.
		================
		*/
		note( direction: number, opcode: number, bytes: number ) {
			if ( journalCount === NET_JOURNAL_RECORDS ) dropOlderHalf();
			const at = journalCount++ * NET_JOURNAL_FIELDS;
			journal[at + FIELD_TIME] = performance.timeOrigin + performance.now();
			journal[at + FIELD_DIRECTION] = direction;
			journal[at + FIELD_OPCODE] = opcode;
			journal[at + FIELD_BYTES] = bytes;
			recent.set( journal.subarray( at, at + NET_JOURNAL_FIELDS ), recentNext * NET_JOURNAL_FIELDS );
			recentNext = (recentNext + 1) % INCIDENT_JOURNAL_ROWS;
			recentCount = Math.min( recentCount + 1, INCIDENT_JOURNAL_ROWS );
		},
		/*
		================
		recent

		The incident ring, oldest first, as rows of [age ms (<= 0), direction,
		opcode, bytes]; rows older than INCIDENT_JOURNAL_AGE_MS are left out.
		================
		*/
		recent(): number[] {
			const now = performance.timeOrigin + performance.now(), rows: number[] = [];
			for ( let i = 0; i < recentCount; i++ ) {
				const at = ((recentNext - recentCount + i + INCIDENT_JOURNAL_ROWS) % INCIDENT_JOURNAL_ROWS) *
					NET_JOURNAL_FIELDS;
				const age = Math.min( 0, Math.round( recent[at + FIELD_TIME]! - now ) );
				if ( age < -INCIDENT_JOURNAL_AGE_MS ) continue;
				rows.push( age, recent[at + FIELD_DIRECTION]!, recent[at + FIELD_OPCODE]!, recent[at + FIELD_BYTES]! );
			}
			return rows;
		},
		/*
		================
		take

		The frames journaled since the last take, or null when there are none.
		================
		*/
		take(): Float64Array | null {
			if ( !journalCount ) return null;
			const taken = journal.slice( 0, journalCount * NET_JOURNAL_FIELDS );
			journalCount = 0;
			return taken;
		}
	};
}
