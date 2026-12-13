/*
===========================================================================

server-mission-hud.ts - the Server Mission gauge's state

Port-only, custom (server SRO_SERVER_MISSIONS). Owns what the gauge
needs between frames:

- the engine's state the worker last published, shown only while the
  shard runs the engine (the state is there) and the Experimental row
  serverMissions is on (owner F46; the row hides the UI only, never the
  server's notices or the player's part in the mission);
- the server clock, rebased on every sync so countdowns run from the
  server's serverNowMs, not the tab's clock (spec §9);
- the hidden-gauge choice, one per character in the platform's book
  (owner F49): visible by default, kept until the player restores it,
  across teleports, reconnections and new missions, and independent of
  the Experimental row. No request goes to the server.

The gauge and the restore icon are exclusive: while the gauge is hidden
its restore icon stands with the guide icons under the minimap
(right-column-gauges.ts draws both).

The globe opens and closes the detailed panel, the HUD's panel "Server
Mission" (server-mission-window.ts draws it). The panel and the gauge
are independent (spec §7): hiding one leaves the other. The panel
closes when the UI goes away (the shard stops the engine, or the
Experimental row is turned off). Past the screen's room its lines
scroll: the hud keeps the first line shown and takes the scrollbar's
arrows, its thumb's drags and the wheel over the lines.

===========================================================================
*/
import { dragRow } from "@/engine/foundation/ui/row-drag";
import type { ServerMissionState } from "@/engine/contracts/server-mission";
import { type ServerMissionGauge, serverMissionGauge, serverMissionPanel } from "@/engine/foundation/ui/server-mission";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import {
	drawServerMissionWindow,
	SERVER_MISSION_SCROLL_ID,
	type ServerMissionList,
	type ServerMissionPaint
} from "./server-mission-window";

// The gauge's controls: the globe (the panel), the cross that hides the
// gauge and the restore icon that shows it again.
export const SERVER_MISSION_GLOBE_ID = "server-mission-globe";
export const SERVER_MISSION_CLOSE_ID = "server-mission-close";
export const SERVER_MISSION_RESTORE_ID = "server-mission-restore";
// The gauge's tooltip region.
export const SERVER_MISSION_GAUGE_ID = "server-mission-gauge";
const MS_PER_SECOND = 1000;
// The scrollbar's controls (chatScrollbar's id suffixes).
const SCROLL_UP_ID = SERVER_MISSION_SCROLL_ID + "-up";
const SCROLL_DOWN_ID = SERVER_MISSION_SCROLL_ID + "-down";
const SCROLL_THUMB_ID = SERVER_MISSION_SCROLL_ID + "-thumb";

/*
================
ServerMissionPointerEvent

The pointer shapes the panel's lines route: a wheel turn over them, and
their scrollbar thumb's drags.
================
*/
export interface ServerMissionPointerEvent {
	readonly kind: string;
	readonly id?: string;
	readonly x?: number;
	readonly y?: number;
	readonly delta?: number;
	readonly dy?: number;
}

/*
================
ServerMissionHudDeps

The platform's hidden-gauge book (character name to true while hidden)
and its save; the HUD's copy and window primitives for the panel, and
its panel slot (toggle opens or closes the panel, close closes it if
open).
================
*/
export interface ServerMissionHudDeps {
	book(): Readonly<Record<string, true>>;
	save( character: string, hidden: boolean ): void;
	copy( key: string ): string;
	paint: ServerMissionPaint;
	togglePanel(): void;
	closePanel(): void;
}

/*
================
createServerMissionHud
================
*/
export function createServerMissionHud( deps: ServerMissionHudDeps ) {
	let state: ServerMissionState | null = null;
	let enabled = false;
	let character = "";
	let clock = { generation: -1, revision: -1, serverMs: 0, atMs: 0 };
	let shownSecond = -1;
	// The panel's first line shown, and what the last frame drew of its
	// lines (null until drawn).
	let firstLine = 0;
	let drawn: ServerMissionList | null = null;

	/*
	================
	scrollTo

	The first line moved to line, within what the last frame drew.
	================
	*/
	function scrollTo( line: number ) {
		firstLine = Math.min( drawn?.lastFirst ?? 0, Math.max( 0, Math.round( line ) ) );
	}

	/*
	================
	serverNowMs

	The server's clock at the local instant atMs.
	================
	*/
	function serverNowMs( atMs: number ): number {
		return clock.serverMs + Math.max( 0, atMs - clock.atMs );
	}

	/*
	================
	present

	Whether the shard runs the engine and the player wants its UI.
	================
	*/
	function present(): boolean {
		return enabled && state !== null;
	}

	/*
	================
	hidden
	================
	*/
	function hidden(): boolean {
		return character !== "" && deps.book()[character] === true;
	}

	/*
	================
	line

	The gauge's line at atMs, whether drawn or hidden; null when nothing
	is to show.
	================
	*/
	function line( atMs: number ): ServerMissionGauge | null {
		return present() ? serverMissionGauge( state!, serverNowMs( atMs ) ) : null;
	}

	return {
		/*
		================
		reconcile

		The worker's state, the Experimental row and the character in the
		world; a newer sync rebases the clock at atMs.
		================
		*/
		reconcile( next: ServerMissionState | undefined, on: boolean, who: string, atMs: number ) {
			state = next ?? null;
			enabled = on;
			character = who;
			if ( state && (state.generation !== clock.generation || state.revision !== clock.revision) ) {
				clock = { generation: state.generation, revision: state.revision, serverMs: state.serverNowMs, atMs };
			}
			if ( !present() ) deps.closePanel();
		},
		present,
		serverNowMs,
		/*
		================
		gauge

		The gauge's line to draw at atMs; null while hidden or empty.
		================
		*/
		gauge( atMs: number ): ServerMissionGauge | null {
			return hidden() ? null : line( atMs );
		},
		/*
		================
		restoreIcon

		Whether the restore icon stands: the gauge has a line to show and
		the player hid it.
		================
		*/
		restoreIcon( atMs: number ): boolean {
			return hidden() && line( atMs ) !== null;
		},
		/*
		================
		columnSlots

		How many gauge slots stand under the minimap (owner F44): the
		Christmas gauge's when present, then this gauge's when drawn. Null
		while the engine's UI is absent: the column keeps its native rule
		(the Christmas slot always reserved).
		================
		*/
		columnSlots( christmas: boolean, atMs: number ): number | null {
			if ( !present() ) return null;
			return (christmas ? 1 : 0) + (!hidden() && line( atMs ) !== null ? 1 : 0);
		},
		/*
		================
		tick

		True when the countdown's second moved while a line shows, so the
		HUD is drawn again.
		================
		*/
		tick( atMs: number ): boolean {
			const second = present() ? Math.floor( serverNowMs( atMs ) / MS_PER_SECOND ) : -1;
			if ( second === shownSecond ) return false;
			shownSecond = second;
			return true;
		},
		/*
		================
		activate

		A click on one of the gauge's controls; false for any other id.
		================
		*/
		activate( id: string ): boolean {
			if ( id === SERVER_MISSION_CLOSE_ID ) deps.save( character, true );
			else if ( id === SERVER_MISSION_RESTORE_ID ) deps.save( character, false );
			else if ( id === SERVER_MISSION_GLOBE_ID ) {
				// The panel opens at its top.
				firstLine = 0;
				drawn = null;
				deps.togglePanel();
			} else if ( id === SCROLL_UP_ID || id === SCROLL_DOWN_ID ) {
				scrollTo( firstLine + (id === SCROLL_UP_ID ? -1 : 1) );
			} else if ( id !== SERVER_MISSION_GAUGE_ID ) return false;
			return true;
		},
		/*
		================
		pointer

		The wheel over the panel's lines and its thumb's drags, against what
		the last frame drew. True when the event was the panel's.
		================
		*/
		pointer( event: ServerMissionPointerEvent ): boolean {
			if ( !drawn ) return false;
			if ( event.kind === "scroll" ) {
				if ( !containsPoint( drawn.rect, event.x ?? -1, event.y ?? -1 ) ) return false;
				scrollTo( firstLine + Math.sign( event.delta ?? 0 ) );
				return true;
			}
			if ( event.id !== SCROLL_THUMB_ID ) return false;
			if ( event.kind === "drag" && drawn.travel > 0 ) {
				firstLine = dragRow( firstLine, event.dy ?? 0, drawn.lastFirst, drawn.travel );
			}
			return true;
		},
		/*
		================
		drawPanel

		The detailed panel at atMs, while the UI is present.
		================
		*/
		drawPanel( frame: UiAuthoredFrame, atMs: number ) {
			if ( !present() ) return;
			const rows = serverMissionPanel( state!, serverNowMs( atMs ), deps.copy );
			drawn = drawServerMissionWindow( frame, deps.paint, {
				rows,
				title: deps.copy( "UIIT_PORT_SERVER_MISSION_TITLE" ),
				firstLine: Math.round( firstLine )
			} );
			if ( Math.round( firstLine ) !== drawn.first ) firstLine = drawn.first;
		},
		/*
		================
		reset

		Back at the login or character select.
		================
		*/
		reset() {
			state = null;
			character = "";
			shownSecond = -1;
			firstLine = 0;
			drawn = null;
		}
	};
}
