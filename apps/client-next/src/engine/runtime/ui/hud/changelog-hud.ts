/*
===========================================================================

changelog-hud.ts - the Changelog window's catalogue state

Port-only, not native (#4962). Two fetches while the window is open:
latest.json names the current release, then that release's published
notes.json (foundation/ui/changelog.ts) — the same files the website
reads, never a hand-edited copy in the client. The discipline mirrors
the Event Calendar's (event-calendar-hud.ts): one request in flight,
a late completion never overwrites a newer one, a failure keeps the
last good notes and retries on a shorter fuse.

===========================================================================
*/

import {
	catalogueLatest,
	catalogueNotes,
	catalogueReleaseRoute,
	CHANGELOG_LATEST_ROUTE,
	type CatalogueNotes,
	type ChangelogEntry
} from "@/engine/foundation/ui/changelog";

const REFRESH_MS = 60_000;
const RETRY_MS = 15_000;

/*
================
ChangelogState
================
*/
export interface ChangelogState {
	readonly status: "idle" | "loading" | "ready" | "failed";
	readonly release: string;
	readonly entries: readonly ChangelogEntry[];
}

/*
================
createChangelogHud

The loaders are the injectable half (a test feeds fixtures); the
defaults read the catalogue off the page origin, like the build
information does.
================
*/
export function createChangelogHud(
	loadLatest: ( signal: AbortSignal ) => Promise<unknown> = signal =>
		fetch( CHANGELOG_LATEST_ROUTE, { credentials: "omit", cache: "no-store", redirect: "error", signal } )
			.then( response => {
				if ( !response.ok ) throw Error( "Catalogue unavailable" );
				return response.json();
			} ),
	loadNotes: ( release: string, signal: AbortSignal ) => Promise<unknown> = ( release, signal ) =>
		fetch( catalogueReleaseRoute( release ), { credentials: "omit", cache: "no-store", redirect: "error", signal } )
			.then( response => {
				if ( !response.ok ) throw Error( "Catalogue notes unavailable" );
				return response.json();
			} )
) {
	let notes: CatalogueNotes | null = null;
	let failed = false;
	let request: AbortController | null = null;
	let nextAtMs = 0;

	/*
	================
	cancel

	Detach before abort: a late completion must not overwrite a newer
	sample.
	================
	*/
	function cancel() {
		const previous = request;
		request = null;
		previous?.abort();
	}

	/*
	================
	state
	================
	*/
	function state(): ChangelogState {
		return {
			status: notes ? "ready" : request ? "loading" : failed ? "failed" : "idle",
			release: notes?.release ?? "",
			entries: notes?.entries ?? []
		};
	}

	/*
	================
	frame

	Called every frame with the window's openness: closed aborts and
	forgets nothing; open fetches when there are no notes yet,
	refreshes stale ones, and retries a failed load on the shorter
	fuse.
	================
	*/
	function frame( nowMs: number, open: boolean ) {
		if ( !open ) {
			cancel();
			return;
		}
		if ( request || nowMs < nextAtMs ) return;
		const controller = new AbortController();
		request = controller;
		const signal = controller.signal;
		loadLatest( signal )
			.then( latestBody => loadNotes( catalogueLatest( latestBody ).release, signal ) )
			.then( notesBody => {
				if ( request !== controller ) return;
				notes = catalogueNotes( notesBody );
				failed = false;
				nextAtMs = nowMs + REFRESH_MS;
			} )
			.catch( () => {
				if ( request !== controller ) return;
				failed = true;
				nextAtMs = nowMs + RETRY_MS;
			} )
			.finally( () => {
				if ( request === controller ) request = null;
			} );
	}

	/*
	================
	reset

	Leaving the session drops the notes and the request with them.
	================
	*/
	function reset() {
		cancel();
		notes = null;
		failed = false;
		nextAtMs = 0;
	}

	return { state, frame, reset };
}
