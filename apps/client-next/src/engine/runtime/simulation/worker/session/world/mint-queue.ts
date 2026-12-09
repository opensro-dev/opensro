/*
===========================================================================

mint-queue.ts - the world session's one outstanding admission mint

A world entry mints two tickets in turn: one opens the transport, one
presents the EnterWorld. At most one mint is outstanding. Its answer waits
here until the session's next step takes it, so the session applies it on
its own clock, never inside the promise. A cancel abandons the mint: an
answer that lands after it is dropped.

===========================================================================
*/
import { mintRefusal } from "./retry-policy";

/*
================
MintKind
================
*/
export type MintKind = "transport" | "enterworld";

/*
================
Mint

The session's ticket minter (session.ts mintWorldToken).
================
*/
export type Mint = ( kind: MintKind, character: string, signal: AbortSignal ) => Promise<string>;

/*
================
Completion

A finished mint: a token, or the failure text and refusal code
(retry-policy.ts mintRefusal).
================
*/
export interface Completion {
	readonly kind: MintKind;
	readonly token?: string;
	readonly error?: string;
	// The refusal code a structured mint refusal carried (the mint throws
	// it as the error message). The retry rule ends on the definitive ones.
	readonly code?: string;
}

/*
================
createMintQueue
================
*/
export function createMintQueue( mint: Mint ) {
	let generation = 0, controller: AbortController | null = null, completion: Completion | null = null;
	/*
	================
	complete

	Kept for the next take only while no cancel came between.
	================
	*/
	function complete( current: number, value: Completion ) {
		if ( generation === current ) completion = value;
	}
	return {
		/*
		================
		request
		================
		*/
		request( kind: MintKind, character: string ) {
			const current = generation;
			controller = new AbortController();
			mint( kind, character, controller.signal ).then(
				token => complete( current, { kind, token } ),
				error => complete( current, { kind, ...mintRefusal( error ) } )
			);
		},
		/*
		================
		take

		The finished mint, once.
		================
		*/
		take(): Completion | null {
			const result = completion;
			if ( !result ) return null;
			completion = null;
			controller = null;
			return result;
		},
		/*
		================
		cancel
		================
		*/
		cancel() {
			generation++;
			controller?.abort();
			controller = null;
			completion = null;
		}
	};
}
