/*
===========================================================================

changelog-hud.ts - the Changelog window's catalogue state

Port-only, custom (#4962). The Features menu checks the small release
pointer in world. Only an open Changelog requests the immutable notes.
Both share one request slot. Losing the session detaches old responses.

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

const BADGE_REFRESH_MS = 15 * 60_000;
const OPEN_REFRESH_MS = 60_000;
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
	let repaint = false;
	let request: AbortController | null = null;
	let latest = "";
	let nextAtMs = 0;
	let readingNotes = false;
	let wasOpen = false;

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
		readingNotes = false;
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
	refresh

	An open panel can use a pointer discovered in the background. Never
	replace previous notes with a partial response or a different release.
	================
	*/
	function refresh( controller: AbortController, nowMs: number, open: boolean ) {
		const signal = controller.signal;
		const lookup = nowMs >= nextAtMs || !latest;
		const pointer = lookup ?
			loadLatest( signal ).then( body => catalogueLatest( body ).release ) :
			Promise.resolve( latest );
		pointer.then( release => {
			if ( request !== controller ) return;
			latest = release;
			failed = false;
			if ( lookup ) nextAtMs = nowMs + (open ? OPEN_REFRESH_MS : BADGE_REFRESH_MS);
			if ( !open || latest === notes?.release ) return;
			readingNotes = true;
			return loadNotes( latest, signal ).then( body => {
				if ( request !== controller ) return;
				const candidate = catalogueNotes( body );
				if ( candidate.release !== latest ) throw Error( "Unexpected changelog release" );
				notes = candidate;
			} );
		} ).catch( () => {
			if ( request !== controller ) return;
			failed = true;
			nextAtMs = nowMs + (open ? RETRY_MS : BADGE_REFRESH_MS);
		} ).finally( () => {
			if ( request !== controller ) return;
			request = null;
			readingNotes = false;
			repaint = true;
		} );
	}

	/*
	================
	frame

	Cancel a closed panel's note request, keeping the inexpensive badge
	check only for players whose shard and preferences expose Changelog.
	================
	*/
	function frame( nowMs: number, open: boolean, menu = false ) {
		const changed = repaint;
		repaint = false;
		const opening = open && !wasOpen;
		wasOpen = open;
		if ( !open && request && (!menu || readingNotes) ) cancel();
		if ( (!open && !menu) || request ) return changed;
		if ( opening && failed ) nextAtMs = 0;
		const needsNotes = open && !failed && latest && latest !== notes?.release;
		if ( nowMs < nextAtMs && !needsNotes ) return changed;
		request = new AbortController();
		refresh( request, nowMs, open );
		return changed;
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
		latest = "";
		wasOpen = false;
		failed = false;
		nextAtMs = 0;
	}

	return { state, frame, reset, latestRelease: () => latest };
}
