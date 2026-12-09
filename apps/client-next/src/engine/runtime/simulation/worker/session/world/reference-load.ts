/*
===========================================================================

reference-load.ts - the references load a version 2 EnterWorld answer needs

A version 2 answer names a references file: the world session cannot bind
it until the tables arrive. While a load is under way (busy), the network
owner keeps the native brackets queued behind it. The load's outcome waits
here until the session's next step takes it. The tables a load published
stay for the next digest-held answer (#4421), which names no references
file and binds on them instead.

===========================================================================
*/
import type { HuntingGuideSource } from "@/engine/contracts/hunting-guide";
import { isDigestHeld, type LoadedReferences, type PublishedReferences, withPublishedReferences } from "./entry-answer";

/*
================
LoadWorldReferences

The session's references loader (http.ts loadWorldReferences): progress
reports each body chunk to the entry deadline (#1010).
================
*/
export type LoadWorldReferences = (
	value: unknown,
	base: string,
	signal: AbortSignal,
	progress?: () => void
) => Promise<LoadedReferences>;

/*
================
Published

The tables and atlas the last load published.
================
*/
export interface Published {
	readonly tables: PublishedReferences;
	readonly huntingGuide?: HuntingGuideSource;
}

/*
================
ReferenceRequest
================
*/
export interface ReferenceRequest {
	readonly bootstrap: object;
	// The answer's references descriptor, passed to the loader untouched.
	readonly value: unknown;
	readonly base: string;
	// The step clock when the answer arrived: the bootstrap's receive time.
	readonly receivedAtMs: number;
	readonly progress: () => void;
}

/*
================
ReferenceOutcome
================
*/
export type ReferenceOutcome = {
	readonly kind: "ready";
	readonly bootstrap: unknown;
	readonly huntingGuide?: HuntingGuideSource;
	readonly receivedAtMs: number;
} | {
	readonly kind: "failed";
	readonly error: string;
};

/*
================
createReferenceLoad
================
*/
export function createReferenceLoad( load: LoadWorldReferences ) {
	let generation = 0, controller: AbortController | null = null, busy = false;
	let outcome: ReferenceOutcome | undefined;
	let published: Published | undefined;
	/*
	================
	loaded

	The published item and object rows and the login's own rows are
	disjoint (the server skips published ids); the catalogs reject a repeat.
	================
	*/
	function loaded( current: number, request: ReferenceRequest, refs: LoadedReferences ) {
		if ( generation !== current ) return;
		const { huntingGuide, ...tables } = refs;
		published = { tables, huntingGuide };
		outcome = {
			kind: "ready",
			receivedAtMs: request.receivedAtMs,
			huntingGuide,
			bootstrap: withPublishedReferences( request.bootstrap, tables, false )
		};
	}
	/*
	================
	failed
	================
	*/
	function failed( current: number, error: unknown ) {
		if ( generation === current ) outcome = { kind: "failed", error: String( error ) };
	}
	return {
		/*
		================
		start
		================
		*/
		start( request: ReferenceRequest ) {
			const current = generation;
			controller = new AbortController();
			busy = true;
			load( request.value, request.base, controller.signal, request.progress ).then(
				refs => loaded( current, request, refs ),
				error => failed( current, error )
			);
		},
		busy: () => busy,
		/*
		================
		take

		The load's outcome, once; the load is idle after it.
		================
		*/
		take(): ReferenceOutcome | undefined {
			const result = outcome;
			if ( !result ) return undefined;
			outcome = undefined;
			busy = false;
			if ( result.kind === "ready" ) controller = null;
			return result;
		},
		/*
		================
		held

		The published tables a digest-held answer binds on, if it is one.
		================
		*/
		held( bootstrap: object, previousHeldConstants: string ): Published | undefined {
			if ( !published || !isDigestHeld( bootstrap, previousHeldConstants ) ) return undefined;
			return published;
		},
		// A fresh character entry takes its tables from its own answer.
		forget() {
			published = undefined;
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
			busy = false;
			outcome = undefined;
		}
	};
}
