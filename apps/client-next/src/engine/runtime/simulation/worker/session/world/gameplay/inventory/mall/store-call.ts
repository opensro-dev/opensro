/*
===========================================================================

store-call.ts - the store page's questions to the shard's own program

Port-only, custom (SRO_STORE_URL; server action/storecall.go). The page's JSON
goes out and the program's comes back, neither read here. The lane never
touches the mall's purchase request: a lost answer is the page's to notice.

===========================================================================
*/
import type { StorePageReply } from "@/engine/contracts/store-page";
import { STORE_CALL_CONTROL } from "@/engine/foundation/gameplay/commerce-controls";

/*
================
createStoreCall
================
*/
export function createStoreCall() {
	let reply: StorePageReply | undefined;
	let answers = 0;

	return {
		/*
		================
		request

		body is JSON text (foundation/ui/store-page.ts checked it).
		================
		*/
		request( id: number, body: string ) {
			return {
				opcode: STORE_CALL_CONTROL,
				payload: new TextEncoder().encode( `{"id":${id},"body":${body}}` )
			};
		},
		/*
		================
		answer
		================
		*/
		answer( payload: Uint8Array ) {
			const row = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( payload ) );
			if ( row?.version !== 1 || !Number.isSafeInteger( row.id ) ) throw Error( "Invalid store answer" );
			answers++;
			reply = typeof row.error === "string" ?
				{ order: answers, id: row.id, error: row.error } :
				{ order: answers, id: row.id, body: row.body };
		},
		/*
		================
		reply
		================
		*/
		reply: () => reply,
		/*
		================
		reset
		================
		*/
		reset() {
			reply = undefined;
		}
	};
}
