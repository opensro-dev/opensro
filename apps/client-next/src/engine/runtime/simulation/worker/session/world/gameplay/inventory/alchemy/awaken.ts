/*
===========================================================================

awaken.ts - worker-side state of the Alchemy window's Upgrade page (#4574)

Port-only, later-native (v1.696), behind the server's SRO_AWAKEN_STONES. One
upgrade at a time, answered when it completes or stops. The inventory owns
every item change; this owner keeps whether the shard has the page and the
request in flight.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { AwakenRequest, AwakenState } from "@/engine/contracts/item-process";
import type { WireFrame } from "@/engine/contracts/network";
import { AWAKEN_REQUEST_OPCODE } from "@/engine/contracts/opcodes";
import { awakenPayload, awakenStopPayload } from "@/engine/foundation/gameplay/awaken-stones";

const FIRST_BAG_SLOT = 13;
// An upgrade unanswered for this long no longer holds the bag. A late answer
// still applies.
export const AWAKEN_ANSWER_TIMEOUT_MS = 10_000;

/*
================
createAwakening
================
*/
export function createAwakening() {
	let enabled = false, pending: AwakenState["pending"] = null;
	return {
		/*
		================
		setEnabled
		================
		*/
		setEnabled( value: boolean ) {
			enabled = value;
		},
		/*
		================
		enabled
		================
		*/
		enabled: (): boolean => enabled,
		/*
		================
		start
		================
		*/
		start( request: AwakenRequest, items: ReadonlyMap<number, InventoryItem>, now: number ): WireFrame {
			const { target, stone } = request;
			const held = [ target, stone ].every( slot => slot >= FIRST_BAG_SLOT && items.has( slot ) );
			if ( !enabled || pending || !held || target === stone ) throw Error( "Awaken upgrade unavailable" );
			pending = { target, stone, startedAtMs: now };
			return { opcode: AWAKEN_REQUEST_OPCODE, payload: awakenPayload( request ) };
		},
		/*
		================
		cancel

		The upgrade stays in flight until the server says so: it may complete
		first.
		================
		*/
		cancel(): WireFrame | null {
			return pending ? { opcode: AWAKEN_REQUEST_OPCODE, payload: awakenStopPayload() } : null;
		},
		/*
		================
		settle
		================
		*/
		settle() {
			pending = null;
		},
		/*
		================
		step
		================
		*/
		step( now: number ): boolean {
			if ( !pending || now - pending.startedAtMs < AWAKEN_ANSWER_TIMEOUT_MS ) return false;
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
		state: (): AwakenState | undefined => enabled ? { pending } : undefined
	};
}
