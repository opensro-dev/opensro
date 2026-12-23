/*
===========================================================================

sockets.ts - worker-side state of the Alchemy window's Socket page (#3911)

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY. One
request at a time: making a socket and destroying a stone answer at once, an
insertion answers when it completes or is stopped. The inventory owns every
item change; this owner keeps the request in flight and the last result.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { SocketAlchemyOutcome, SocketAlchemyRequest, SocketAlchemyState } from "@/engine/contracts/item-process";
import { SOCKET_ALCHEMY_REQUEST_OPCODE } from "@/engine/contracts/opcodes";
import { socketAlchemyCancelPayload, socketAlchemyPayload } from "@/engine/foundation/gameplay/socket-alchemy";
import { MAX_ITEM_SOCKETS } from "@/engine/foundation/gameplay/inventory-item";

const FIRST_BAG_SLOT = 13;
const LAST_SLOT = 255;
// A death or a teleport ends an insertion without an answer, so a request
// unanswered for this long no longer holds the bag. A late answer still applies.
export const SOCKET_ANSWER_TIMEOUT_MS = 10_000;

interface Frame {
	readonly opcode: number;
	readonly payload: Uint8Array;
}

/*
================
bagItem
================
*/
function bagItem( slot: number | undefined, items: ReadonlyMap<number, InventoryItem> ): boolean {
	return slot !== undefined && Number.isInteger( slot ) && slot >= FIRST_BAG_SLOT && slot <= LAST_SLOT &&
		items.has( slot );
}

/*
================
socketRevisionsMatch

The worker can receive a new bag row after the UI took its snapshot.
Drop an outdated click before it reserves the bag or sends a packet.
================
*/
export function socketRevisionsMatch(
	request: SocketAlchemyRequest,
	items: ReadonlyMap<number, InventoryItem>,
	present: ( item: InventoryItem ) => InventoryItem
): boolean {
	const matches = ( slot: number | undefined, revision: number | undefined ) => {
		const item = slot === undefined ? undefined : items.get( slot );
		return revision === undefined || (!!item && present( item ).socketRevision === revision);
	};
	return matches( request.target, request.targetRevision ) && matches( request.stone, request.stoneRevision );
}

/*
================
createSocketAlchemy
================
*/
export function createSocketAlchemy() {
	let pending: (SocketAlchemyRequest & { readonly startedAtMs: number; }) | null = null;
	let outcome: SocketAlchemyOutcome | undefined, outcomes = 0;
	return {
		/*
		================
		start
		================
		*/
		start( request: SocketAlchemyRequest, items: ReadonlyMap<number, InventoryItem>, now: number ): Frame {
			const known = Number.isInteger( request.index ) && request.index >= 0 && request.index < MAX_ITEM_SOCKETS;
			if ( pending || !known || !bagItem( request.target, items ) ) throw Error( "Socket alchemy unavailable" );
			if (
				request.action === "insert" && (!bagItem( request.stone, items ) || request.stone === request.target)
			) {
				throw Error( "Socket stone unavailable" );
			}
			pending = { ...request, startedAtMs: now };
			return { opcode: SOCKET_ALCHEMY_REQUEST_OPCODE, payload: socketAlchemyPayload( request ) };
		},
		/*
		================
		cancel

		Only an insertion waits, so only it can be stopped. It stays in flight
		until the server says so: it may complete first.
		================
		*/
		cancel(): Frame | null {
			if ( pending?.action !== "insert" ) return null;
			return { opcode: SOCKET_ALCHEMY_REQUEST_OPCODE, payload: socketAlchemyCancelPayload() };
		},
		/*
		================
		settle
		================
		*/
		settle( result?: Omit<SocketAlchemyOutcome, "sequence"> ) {
			pending = null;
			if ( result ) outcome = { ...result, sequence: ++outcomes };
		},
		/*
		================
		step
		================
		*/
		step( now: number ): boolean {
			if ( !pending || now - pending.startedAtMs < SOCKET_ANSWER_TIMEOUT_MS ) return false;
			pending = null;
			return true;
		},
		/*
		================
		pending
		================
		*/
		pending: (): boolean => pending !== null,
		/*
		================
		state
		================
		*/
		state: (): SocketAlchemyState => ({ pending, ...(outcome ? { outcome } : {}) }),
		/*
		================
		reset
		================
		*/
		reset() {
			pending = null;
			outcome = undefined;
		}
	};
}
