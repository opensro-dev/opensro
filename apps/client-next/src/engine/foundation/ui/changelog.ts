/*
===========================================================================

changelog.ts - the published patch notes, parsed strictly

Port-only, not native (#4962). The Changelog window reads the notes the
catalogue already publishes: latest.json names the current release and
<catalogue>/release/notes.json carries its entries. That is the same
copy the website reads, so there is no hand-edited second list; the
writers are catalogue.go's build (apps/server/internal/catalogue).

The fetch and window state live in runtime/ui/hud/changelog-hud.ts;
the window in hud/changelog-view.ts; the renderer paints in ui.ts.

===========================================================================
*/

// The catalogue's stable pointer to the current release, same origin.
export const CHANGELOG_LATEST_ROUTE = "/catalogue/latest.json";

/*
================
catalogueReleaseRoute

The published notes.json of one release.
================
*/
export function catalogueReleaseRoute( release: string ): string {
	return "/catalogue/" + encodeURIComponent( release ) + "/notes.json";
}

/*
================
CatalogueLatest

The current release, as latest.json names it.
================
*/
export interface CatalogueLatest {
	readonly release: string;
}

/*
================
ChangelogEntry

One patch note: the merge date, the area it touched and the one
player-facing sentence the merged change wrote (PR # pr).
================
*/
export interface ChangelogEntry {
	readonly date: string;
	readonly area: string;
	readonly text: string;
	readonly pr: number;
}

/*
================
CatalogueNotes

The parsed notes.json of one release.
================
*/
export interface CatalogueNotes {
	readonly release: string;
	readonly entries: readonly ChangelogEntry[];
}

/*
================
catalogueLatest

The strict reader for latest.json. The catalogue generates the body
from one typed shape, so a malformed answer refuses the whole load
rather than guessing a release.
================
*/
export function catalogueLatest( value: unknown ): CatalogueLatest {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw Error( "Invalid catalogue latest" );
	const latest = value as Record<string, unknown>;
	if ( typeof latest.release !== "string" || !latest.release ) throw Error( "Invalid catalogue latest" );
	return { release: latest.release };
}

/*
================
catalogueNotes

The strict reader for one release's notes.json. A malformed row
refuses the whole answer rather than drawing a window with a silent
hole in it, mirroring scheduleFeed (event-calendar.ts).
================
*/
export function catalogueNotes( value: unknown ): CatalogueNotes {
	if ( !value || typeof value !== "object" || Array.isArray( value ) ) throw Error( "Invalid catalogue notes" );
	const notes = value as Record<string, unknown>;
	if ( !Array.isArray( notes.entries ) ) throw Error( "Invalid catalogue notes" );
	const parsed = notes.entries.map( ( row ): ChangelogEntry => {
		if ( !row || typeof row !== "object" || Array.isArray( row ) ) throw Error( "Invalid catalogue note" );
		const entry = row as Record<string, unknown>;
		return noteEntry( entry );
	} );
	const MERGE_ONLY = /^none\b(?:\s*[-\u2013\u2014:]\s*.*|[.!]?)$/i;
	const NOTE_SPACE = /\s+/g;
	const seen = new Set<string>();
	const entries = parsed.filter( row => {
		const key = row.pr + "/" + row.text.trim().replace( NOTE_SPACE, " " ).toLowerCase();
		if ( seen.has( key ) || MERGE_ONLY.test( row.text.trim() ) ) return false;
		seen.add( key );
		return true;
	} );
	return { release: typeof notes.release === "string" ? notes.release : "", entries };
}

/*
================
noteEntry

One note row, checked field by field: a YYYY-MM-DD merge date, a
non-empty area and sentence, and the pull request number.
================
*/
function noteEntry( entry: Record<string, unknown> ): ChangelogEntry {
	const { date, area, text, pr } = entry;
	if (
		typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test( date ) ||
		typeof area !== "string" || !area ||
		typeof text !== "string" || !text ||
		typeof pr !== "number" || !Number.isInteger( pr ) || pr < 0
	) throw Error( "Invalid catalogue note" );
	return { date, area, text, pr };
}
