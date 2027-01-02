/*
===========================================================================

unique-status-hud.ts - the Unique Status window's state (port-only)

Port-only, not native (#3531). The window lists the uniques of the
worker's feed (contracts/unique-status.ts) on four tabs and lets the
player mark uniques to be alerted about. Edits are a draft until Save:
the marks, whether appearances and deaths alert, whether an alert plays
a sound, and whether the browser may speak.
Saving is also the only moment browser permission is asked for (ui.ts
asks, right there, after the player opted in). Alerts follow the saved
list, never the draft.

This owner carries the window's whole behaviour: the click routing,
the list's wheel and thumb state, and the server clock run forward
between feed frames. ui.ts keeps only the window admission, the
draw-operation loop, and what a Save can ask for (persisting the list,
playing the alert sound once, requesting the browser's permission).

Alert changes are decided here, on the feed's revision: the first feed
after entering the world is the baseline and alerts on nothing, so a
player is never told of a death that predates their session.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import { dragRow } from "@/engine/foundation/ui/row-drag";
import type { UiRect } from "@/engine/contracts/ui";
import type { UniqueStatusFeed } from "@/engine/contracts/unique-status";
import {
	emptyUniqueNotify,
	uniqueNotifySettings,
	uniqueStatusAlertText,
	uniqueStatusFlips,
	uniqueStatusSpecies,
	type UniqueNotifySettings,
	type UniqueStatusFlip,
	type UniqueStatusTab
} from "@/engine/foundation/gameplay/unique-status";
import { containsPoint } from "@/engine/foundation/ui/hit-test";
import { askBrowserNotice, browserNoticeState, showBrowserNotice } from "./browser-notice";

// The list's scroll bar: its arrows and its thumb.
const SCROLL = verticalScrollIds( "unique-status-scroll" );

/*
================
UniqueStatusDraft

The window's unsaved edits: the marked references, and the toggles.
================
*/
export interface UniqueStatusDraft {
	readonly refs: readonly number[];
	readonly spawns: boolean;
	readonly deathsToo: boolean;
	readonly sound: boolean;
	readonly browser: boolean;
}

/*
================
UniqueStatusAction

What a click asks the page to do beyond the state it already changed:
persist this saved list, play the alert sound when Save turned it on (so
the player hears what to listen for), and ask the browser's permission -
on Save, and only there: when it turned browser notifications on, or while
the browser has not allowed them yet. They stay in ui.ts.
================
*/
export interface UniqueStatusAction {
	readonly save: UniqueNotifySettings | null;
	readonly playSound: boolean;
	readonly askPermission: boolean;
}

/*
================
UniqueStatusPointerEvent

The pointer shapes the list routes: a wheel turn over it, and its
scrollbar thumb's drags.
================
*/
export interface UniqueStatusPointerEvent {
	readonly kind: string;
	readonly id?: string;
	readonly x?: number;
	readonly y?: number;
	readonly delta?: number;
	readonly dy?: number;
}

/*
================
notifyBrowserUnique

The browser's own notification for a marked unique's flip - only when
the saved list allows it and the browser's permission (granted at
Save, never asked here) is in place.
================
*/
export function notifyBrowserUnique( flip: UniqueStatusFlip, allowed: boolean ): void {
	if ( allowed ) showBrowserNotice( flip.row.name, uniqueStatusAlertText( flip ) );
}

/*
================
askBrowserUnique

The question a Save asks; an allowed browser answers with a first
notice, so the player sees that the alerts arrive.
================
*/
export function askBrowserUnique( copy: ( key: string ) => string, answered: () => void ): void {
	askBrowserNotice( copy( "UIIT_PORT_UNIQUE_STATUS_TITLE" ), copy( "UIIT_PORT_UNIQUE_STATUS_BROWSER_ON" ), answered );
}

/*
================
createUniqueStatusHud
================
*/
export function createUniqueStatusHud(
	book: Readonly<Record<string, UniqueNotifySettings>> | (() => Readonly<Record<string, UniqueNotifySettings>>)
) {
	// The runtime hands a getter: the UI is built before the platform that
	// holds the saved book, so the book is read when a character attaches.
	const readBook = typeof book === "function" ? book : () => book;
	let tab: UniqueStatusTab = "all";
	let firstRow = 0;
	// The character the settings belong to, its saved list, and the draft.
	let character = "";
	let saved: UniqueNotifySettings = emptyUniqueNotify();
	let draft: UniqueStatusDraft = emptyUniqueNotify();
	// The last feed the alerts were decided against (null = no baseline).
	let lastRows: UniqueStatusFeed["rows"] | null = null;
	// The list the last frame drew (its rect, rows, page) and how far
	// its scrollbar thumb travels: the pointer routes against these.
	let drawnList: { readonly rect: UiRect; readonly total: number; readonly page: number; } | null = null;
	let thumbTravel = 0;
	// The server's clock at the last feed frame, run forward locally.
	let clockRevision = -1;
	let clockBase = { serverMs: 0, atMs: 0 };
	/*
================
dirty

Unsaved edits exist (the Save button's state).
================
	*/
	function dirty(): boolean {
		return draft.spawns !== saved.spawns ||
			draft.deathsToo !== saved.deathsToo ||
			draft.sound !== saved.sound ||
			draft.browser !== saved.browser ||
			draft.refs.length !== saved.refs.length ||
			draft.refs.some( ( ref, i ) => ref !== saved.refs[i] );
	}
	/*
================
scroll

Moves the first visible row by whole rows, clamped to the list.
================
	*/
	function scroll( delta: number, total: number, page: number ) {
		firstRow = Math.min( Math.max( 0, total - page ), Math.max( 0, Math.round( firstRow ) + delta ) );
	}
	/*
================
dragThumb

The scrollbar thumb dragged by dy pixels over its travel.
================
	*/
	function dragThumb( dy: number, total: number, page: number ) {
		if ( thumbTravel <= 0 ) return;
		const range = Math.max( 0, total - page );
		firstRow = dragRow( firstRow, dy, range, thumbTravel );
	}
	return {
		/*
================
state

What the window draws: the tab and the first visible row. (The window
itself is the "Unique Status" panel; ui.ts owns its opening.)
================
		*/
		state: () => ({ tab, firstRow: Math.round( firstRow ) }),
		/*
================
draft
================
		*/
		draft: () => draft,
		/*
================
savedSettings

The list alerts follow for the attached character.
================
		*/
		savedSettings: () => saved,
		/*
================
character
================
		*/
		character: () => character,
		/*
================
attach

Points the window at a character and its saved list (the book from
platform storage). A different character re-reads the book and drops
any unsaved edits; the same one keeps them.
================
		*/
		attach( name: string ) {
			if ( name === character ) return;
			character = name;
			saved = name ? uniqueNotifySettings( readBook()[name] ) : emptyUniqueNotify();
			draft = saved;
			firstRow = 0;
		},
		/*
================
click

One control of the window, by its id: switches the tab, toggles a
mark or an option, steps the list, or takes the Save. Returns what
the page must still do (see UniqueStatusAction), or null when the id
is not this window's.
================
		*/
		click( id: string ): UniqueStatusAction | null {
			if ( id.startsWith( "unique-status-tab:" ) ) {
				tab = id.slice( "unique-status-tab:".length ) as UniqueStatusTab;
				firstRow = 0;
			} else if ( id.startsWith( "unique-status-mark:" ) ) {
				const refObjId = Number( id.split( ":" )[1] );
				const refs = draft.refs.includes( refObjId ) ?
					draft.refs.filter( ( ref ) => ref !== refObjId ) :
					[ ...draft.refs, refObjId ].sort( ( a, b ) => a - b );
				draft = { ...draft, refs };
			} else if ( id === "unique-status-spawns" ) {
				draft = { ...draft, spawns: !draft.spawns };
			} else if ( id === "unique-status-deaths" ) {
				draft = { ...draft, deathsToo: !draft.deathsToo };
			} else if ( id === "unique-status-sound" ) {
				draft = { ...draft, sound: !draft.sound };
			} else if ( id === "unique-status-browser" ) {
				draft = { ...draft, browser: !draft.browser };
			} else if ( id === "unique-status-save" ) {
				// A question the player closed is asked again, list unchanged or not.
				if ( !dirty() ) {
					return {
						save: null,
						playSound: false,
						askPermission: saved.browser && browserNoticeState() === "default"
					};
				}
				const turnedOn = draft.browser && !saved.browser;
				const soundTurnedOn = draft.sound && !saved.sound;
				saved = {
					refs: [ ...draft.refs ],
					spawns: draft.spawns,
					deathsToo: draft.deathsToo,
					sound: draft.sound,
					browser: draft.browser
				};
				draft = saved;
				return {
					save: saved,
					playSound: soundTurnedOn,
					askPermission: turnedOn || (saved.browser && browserNoticeState() !== "granted")
				};
			} else if ( id === SCROLL.up || id === SCROLL.down ) {
				scroll( id === SCROLL.up ? -1 : 1, drawnList?.total ?? 0, drawnList?.page ?? 0 );
			} else {
				return null;
			}
			return { save: null, playSound: false, askPermission: false };
		},
		/*
================
pointer

The wheel over the drawn list and its thumb's drags, against the
geometry the last frame drew. True when the event was the list's
(whether or not the position moved).
================
		*/
		pointer( event: UniqueStatusPointerEvent ): boolean {
			if ( event.kind === "scroll" ) {
				if ( !drawnList || !containsPoint( drawnList.rect, event.x ?? -1, event.y ?? -1 ) ) {
					return false;
				}
				scroll( Math.sign( event.delta ?? 0 ), drawnList.total, drawnList.page );
				return true;
			}
			if ( event.id === SCROLL.thumb && drawnList ) {
				if ( event.kind === "drag" ) dragThumb( event.dy ?? 0, drawnList.total, drawnList.page );
				return true;
			}
			return false;
		},
		/*
================
noteDrawn

Records what the last frame drew of the list: its geometry, and its
scrollbar thumb's travel when a bar was drawn.
================
		*/
		noteDrawn(
			list: { readonly rect: UiRect; readonly total: number; readonly page: number; },
			travel?: number
		) {
			drawnList = list;
			if ( travel !== undefined ) thumbTravel = travel;
		},
		/*
================
serverNowMs

The server's clock at `atMs`: the last feed's time run forward by the
local one, so "50 min ago" keeps moving between feed frames. A feed
revision rebases it; no feed reads as 0.
================
		*/
		serverNowMs( feed: UniqueStatusFeed | null, atMs: number ): number {
			if ( !feed ) return 0;
			if ( feed.revision !== clockRevision ) {
				clockRevision = feed.revision;
				clockBase = { serverMs: feed.serverNowMs, atMs };
			}
			return clockBase.serverMs + Math.max( 0, atMs - clockBase.atMs );
		},
		dirty,
		/*
================
reconcile

The flips the saved list alerts on in this feed: a marked unique that
spawned (only with spawns on), and one that died (only with deathsToo).
The first feed is
the baseline and alerts on nothing. With the Experimental row off the
flips are still consumed, so turning it back on never alerts on an
old change.
================
		*/
		reconcile( feed: UniqueStatusFeed | null | undefined, enabled: boolean ): readonly UniqueStatusFlip[] {
			if ( !feed ) return [];
			const previous = lastRows;
			lastRows = feed.rows;
			if ( !enabled || previous === null ) return [];
			return uniqueStatusFlips( previous, feed.rows ).filter( ( flip ) =>
				saved.refs.includes( uniqueStatusSpecies( flip.row ) ) &&
				(flip.spawned ? saved.spawns : saved.deathsToo)
			);
		},
		/*
================
reset

Leaving the world forgets the baseline, the drawn list and the
clock: the next world's first feed starts a fresh one.
================
		*/
		reset() {
			lastRows = null;
			firstRow = 0;
			drawnList = null;
			thumbTravel = 0;
			clockRevision = -1;
			clockBase = { serverMs: 0, atMs: 0 };
		}
	};
}
