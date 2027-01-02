/*
===========================================================================

runtime-phases.ts - what each frontend phase shows

The frontend moves through the title, the dock, character creation, the
world's loading screen and the world (frontend/flow). The frame asks the
same few questions of the phase each frame; their answers live here, as
named sets, so no stage spells a phase list of its own.

===========================================================================
*/

// The dock's characters stand in these phases (the dock, its arrival and
// departure, and the creation and race screens that share its stage).
const DOCK_PHASES: ReadonlySet<string> = new Set( [
	"loading-dock",
	"dock-arrival",
	"dock",
	"departing",
	"create-arrival",
	"create",
	"create-return",
	"loading-race",
	"race-zoom",
	"title-exit"
] );
// The creation preview's camera and character show in these phases.
const CREATION_PREVIEW_PHASES: ReadonlySet<string> = new Set( [ "loading-create", "customize", "create-exit" ] );
// The creation stage's characters stand in these phases.
const CREATION_STAGE_PHASES: ReadonlySet<string> = new Set( [ "create", "create-return", "race-zoom" ] );
// The world stream follows the player in these phases.
const WORLD_STREAM_PHASES: ReadonlySet<string> = new Set( [ "loading-world", "world" ] );
// The title music is silent in these phases.
const SILENT_PHASES: ReadonlySet<string> = new Set( [ "loading-title", "loading-world", "world", "failed" ] );

// The phases a signed-in page can report from. A page that resumes its own
// session skips character select, and one short of memory may end while it
// still enters the world: waiting for the world lost that report (#4545).
const REPORTING_PHASES: readonly string[] = [ "character-select", "connecting", "entering-world", "world" ];

/*
================
dockActive
================
*/
export function dockActive( phase: string ): boolean {
	return DOCK_PHASES.has( phase );
}

/*
================
creationPreview
================
*/
export function creationPreview( phase: string ): boolean {
	return CREATION_PREVIEW_PHASES.has( phase );
}

/*
================
creationStage
================
*/
export function creationStage( phase: string ): boolean {
	return CREATION_STAGE_PHASES.has( phase );
}

/*
================
streamsWorld
================
*/
export function streamsWorld( phase: string ): boolean {
	return WORLD_STREAM_PHASES.has( phase );
}

/*
================
titleMusic
================
*/
export function titleMusic( phase: string ): boolean {
	return !SILENT_PHASES.has( phase );
}

/*
================
restartReportable

Whether a session phase is far enough along to file the previous page's end.
================
*/
export function restartReportable( phase: string ): boolean {
	return REPORTING_PHASES.includes( phase );
}
