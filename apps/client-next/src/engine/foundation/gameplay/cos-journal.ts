/*
===========================================================================

cos-journal.ts - the owned-companion records the client kept and lost

Port-only diagnostics, not native: nothing here changes what the client
does. A pet or transport whose status icon is gone (no icon, so no manage
window) cannot be root-caused from a report: the network journal names
only opcodes and sizes for two minutes, and the record may have gone long
before (BR-261216-1532-01A8: a trade horse alive and owned, no record,
the cause outside the window). These rows are kept for the whole session:
  - event rows, [atMs, event, gid, refObjId, band]: COS_JOURNAL_CREATED a
    0x3158 record kept, COS_JOURNAL_DROPPED a 0x3158 whose reference the
    client does not hold (decodeCosRecord gave null; band 0),
    COS_JOURNAL_REMOVED the 0x3508 kind 1 removal (refObjId and band of
    the record it removed, 0 for none), COS_JOURNAL_CLEARED a world
    bootstrap dropping every record (gid, refObjId, band 0);
  - held rows, the records at capture: [gid, refObjId, band].
Numbers only, so the shared report copy carries every row and no name.

===========================================================================
*/
import type { CosRecord } from "@/engine/contracts/gameplay";
import { appendRow } from "./speed-journal";

// How many event rows the journal keeps, and the numbers in each row.
export const COS_JOURNAL_ROWS = 64;
export const COS_JOURNAL_FIELDS = 5;
export const COS_HELD_FIELDS = 3;
export const COS_JOURNAL_CREATED = 1;
export const COS_JOURNAL_DROPPED = 2;
export const COS_JOURNAL_REMOVED = 3;
export const COS_JOURNAL_CLEARED = 4;
// A 0x3158 record opens with [u32 gid][u32 refObjId].
const IDENTITY_BYTES = 8;

/*
================
CosJournalState
================
*/
export type CosJournalState = {
	readonly cosJournal: readonly number[];
	readonly cosHeld: readonly number[];
};

/*
================
cosRecordIdentity

The gid and reference a 0x3158 names, whether or not it decodes; zeros
for a payload too short to name them.
================
*/
export function cosRecordIdentity( p: Uint8Array ): readonly [number, number] {
	if ( p.length < IDENTITY_BYTES ) return [ 0, 0 ];
	const v = new DataView( p.buffer, p.byteOffset, IDENTITY_BYTES );
	return [ v.getUint32( 0, true ), v.getUint32( 4, true ) ];
}

/*
================
createCosJournal
================
*/
export function createCosJournal() {
	let rows: readonly number[] = [], held: readonly number[] = [];
	return {
		/*
		================
		note
		================
		*/
		note( atMs: number, event: number, gid = 0, refObjId = 0, band = 0 ) {
			rows = appendRow( rows, [ atMs, event, gid, refObjId, band ], COS_JOURNAL_ROWS );
		},
		/*
		================
		state

		The event rows and the records held now, each the same array
		until it changes.
		================
		*/
		state( records: Iterable<Pick<CosRecord, "gid" | "refObjId" | "band">> ): CosJournalState {
			const next: number[] = [];
			for ( const record of records ) next.push( record.gid, record.refObjId, record.band );
			// The same array while the rows are equal: a gameplay event
			// carries only the fields whose identity changed.
			if ( next.length !== held.length || next.some( ( n, i ) => n !== held[i] ) ) held = next;
			return { cosJournal: rows, cosHeld: held };
		}
	};
}
