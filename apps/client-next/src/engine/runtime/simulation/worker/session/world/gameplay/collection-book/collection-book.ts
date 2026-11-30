/*
===========================================================================

collection-book.ts - the Collection Book feed (v1.188 port, 0x3FD4)

#4898: with SRO_CAP110_TEMPLE on, the shard sends the character's
registered Collection Book slots once at enter-world and after every
registration (port choice 3; the native book rides the player
serialization instead, research/findings/
forgotten-world-collection-book-v1188.md, section 3). This owner decodes
the latest snapshot for the book window; nothing arrives when the switch
is off, and the window is then never offered.

===========================================================================
*/
import type { CollectionBookFeed } from "@/engine/contracts/collection-book";
import type { WireFrame } from "@/engine/contracts/network";
import {
	decodeCollectionBookSnapshot,
	OP_COLLECTION_BOOK_SNAPSHOT
} from "@/engine/foundation/gameplay/collection-book";

/*
================
createCollectionBook
================
*/
export function createCollectionBook() {
	let feed: CollectionBookFeed | null = null;
	// Never reset: a revision restarting after a teleport would look
	// like the book standing still to the window.
	let revision = 0;

	return {
		/*
		================
		receive

		Consumes a collection book snapshot; false for any other opcode.
		A snapshot replaces the feed wholesale, so a registration the
		server dropped never lingers. An empty book is a snapshot too:
		the window exists with nothing registered. A malformed snapshot
		is a protocol error and leaves the last feed standing.
		================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_COLLECTION_BOOK_SNAPSHOT ) return false;
			feed = { themes: decodeCollectionBookSnapshot( frame.payload ), revision: ++revision };
			return true;
		},
		view: () => feed,
		/*
		================
		clear

		Drops the feed but keeps the revision (see above).
		================
		*/
		clear() {
			feed = null;
		}
	};
}
