/*
===========================================================================

title-requests.ts - the title lane's one request in flight

The title screens run one request at a time. A new request cancels the
last: its generation moves on and its controller aborts. An answer lands
as the next step's completion only while its generation is still current
and the owner is alive, so a replaced request never publishes. The title
owner (title.ts) reads the completion with take().

===========================================================================
*/
import type { CharacterOperationResult } from "@/engine/contracts/session";

/*
================
CompletionKind
================
*/
export type CompletionKind =
	| "login"
	| "restore"
	| "logout"
	| "return-to-dock"
	| "servers"
	| "roster"
	| "character-operation";

/*
================
HttpAnswer

One session request's answer (http.ts SessionResponse).
================
*/
export interface HttpAnswer {
	readonly httpOk: boolean;
	readonly status: number;
	readonly body: unknown;
	readonly refusal?: string;
}

/*
================
Completion

A landed answer, or the failure that stands for it, with what the
request expected of it.
================
*/
export interface Completion {
	readonly generation: number;
	readonly value?: HttpAnswer;
	readonly error?: string;
	readonly expectedShard: string;
	readonly kind: CompletionKind;
	readonly operation?: CharacterOperationResult;
	readonly action?: number;
	readonly expectedCharacter?: string;
	readonly apiBase: string;
}

/*
================
CompletionFacts

What a request knows when it is sent: everything but its answer.
================
*/
export type CompletionFacts = Omit<Completion, "generation" | "value" | "error">;

/*
================
Failure

The error a failed request lands with, from its rejection.
================
*/
export type Failure = ( reason: unknown ) => string;

/*
================
TitleRequests
================
*/
export interface TitleRequests {
	cancel(): void;
	open(): AbortSignal;
	current(): number;
	live( generation: number ): boolean;
	settle( completion: Completion ): void;
	land( generation: number, request: Promise<HttpAnswer>, facts: CompletionFacts, failure: Failure ): void;
	take(): Completion | null;
	dispose(): void;
}

/*
================
createTitleRequests
================
*/
export function createTitleRequests(): TitleRequests {
	let generation = 0, disposed = false;
	let controller: AbortController | null = null, completion: Completion | null = null;

	/*
	================
	cancel

	The request in flight is replaced: its answer can no longer land.
	================
	*/
	function cancel() {
		generation++;
		controller?.abort();
		controller = null;
		completion = null;
	}

	/*
	================
	open

	The signal of the next request, under the current generation.
	================
	*/
	function open(): AbortSignal {
		controller = new AbortController();
		return controller.signal;
	}

	/*
	================
	live
	================
	*/
	function live( at: number ): boolean {
		return !disposed && at === generation;
	}

	/*
	================
	settle

	Lands a completion while its generation is current.
	================
	*/
	function settle( next: Completion ) {
		if ( live( next.generation ) ) completion = next;
	}

	/*
	================
	land

	request's answer, or failure's error when it fails, as the completion
	of the request sent under generation at.
	================
	*/
	function land( at: number, request: Promise<HttpAnswer>, facts: CompletionFacts, failure: Failure ) {
		request.then(
			value => settle( { ...facts, generation: at, value } ),
			reason => settle( { ...facts, generation: at, error: failure( reason ) } )
		);
	}

	/*
	================
	take

	The landed completion, once. The request it answers is over.
	================
	*/
	function take(): Completion | null {
		const result = completion;
		if ( !result ) return null;
		completion = null;
		controller = null;
		return result;
	}

	return {
		cancel,
		open,
		current: () => generation,
		live,
		settle,
		land,
		take,
		dispose() {
			disposed = true;
		}
	};
}
