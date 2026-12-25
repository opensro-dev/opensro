/*
===========================================================================

player-action-menu.ts - who a clicked player's action menu may act on

Port-only, not native (#3924). Neither client opens a menu on a left
click: v1.150 has none, and the later client's CNIFTargetMenu (#5118)
opens on a stationary right click under its own interface. This menu is
the default interface's own: it shows each action only when the action
can land, and every range below is the server's own rule, so a shown
entry is one the server accepts. The menu's entries send the existing
native commands; nothing here speaks to the wire.

===========================================================================
*/

import type { UiRect } from "@/engine/contracts/ui";
import { type RegionXZ, worldDelta } from "@/engine/foundation/world/world-space";

// The server's exchange reach (action/exchange.go's exchangeReach, the
// native `length < 320`): past it the exchange ask is refused as too far.
export const PLAYER_ACTION_EXCHANGE_REACH = 320;
// The server's party invite reach (social/party register.go's
// playerHitRange): past it the invite is refused as too far.
export const PLAYER_ACTION_PARTY_REACH = 600;
// The menu plate's width: the widest entry label at the native button
// height, with the plate's inset on both sides.
export const PLAYER_ACTION_MENU_WIDTH = 148;
// One entry row: the native button height the HUD's button primitive draws.
export const PLAYER_ACTION_MENU_ROW_HEIGHT = 24;
// The target name's header row above the entries.
export const PLAYER_ACTION_MENU_HEADER_HEIGHT = 20;
// The plate's inset around the header and the entries.
export const PLAYER_ACTION_MENU_PADDING = 4;
// A press that stays within this many pixels of its start is a click,
// not a drag: the later client's own stationary-click slop (platform.ts's
// PLAYER_MENU_CLICK_SLOP for its right-click menu).
export const PLAYER_ACTION_MENU_CLICK_SLOP = 4;

/*
================
PlayerActionEntry

One action the menu may offer, in the menu's top-to-bottom order (the
issue's order: whisper, exchange, party invite, add friend, trace).
================
*/
export type PlayerActionEntry = "whisper" | "exchange" | "party" | "friend" | "trace";

/*
================
PlayerActionFacts

What the menu's gating reads about its target: the entity the click
picked, the 3D distance to the local player, and the local player's own
party and friend lists.
================
*/
export interface PlayerActionFacts {
	readonly isPlayer: boolean;
	readonly isSelf: boolean;
	readonly alive: boolean;
	readonly distance: number;
	readonly inMyParty: boolean;
	readonly isFriend: boolean;
}

/*
================
playerActionDistance

The 3D distance between two poses. Positions are local to their region, so
two players side by side across a region border are measured through it.
================
*/
export function playerActionDistance(
	from: RegionXZ & { readonly y: number; },
	to: RegionXZ & { readonly y: number; }
): number {
	const [dx, dz] = worldDelta( from, to );
	return Math.hypot( dx, to.y - from.y, dz );
}

/*
================
playerActionEntries

The entries a menu on this target shows, or none when no menu may open
at all: only another living player is ever offered. Whisper and Trace
reach any such player; Exchange and Party invite are the server's own
ranges; a party member needs no invite and a friend no second request.
================
*/
export function playerActionEntries( facts: PlayerActionFacts ): readonly PlayerActionEntry[] {
	if ( !facts.isPlayer || facts.isSelf || !facts.alive ) return [];
	const entries: PlayerActionEntry[] = [ "whisper" ];
	if ( facts.distance < PLAYER_ACTION_EXCHANGE_REACH ) entries.push( "exchange" );
	if ( !facts.inMyParty && facts.distance <= PLAYER_ACTION_PARTY_REACH ) entries.push( "party" );
	if ( !facts.isFriend ) entries.push( "friend" );
	entries.push( "trace" );
	return entries;
}

/*
================
createPlayerActionPress

One left press being told apart from a drag, the platform's half of the
menu: a press that stays inside the slop until its release is a click
and may open the menu; a press that leaves it is a drag and never does.
The slop is the later client's own stationary-click slop (platform.ts's
PLAYER_MENU_CLICK_SLOP, its right-click menu's measure). The press
still selects on its way down (native 67CCA0); only the menu waits for
the release.
================
*/
export function createPlayerActionPress() {
	let press: { x: number; y: number; moved: boolean; } | null = null;
	return {
		/*
		================
		down
		================
		*/
		down( x: number, y: number ) {
			press = { x, y, moved: false };
		},
		/*
		================
		move
		================
		*/
		move( x: number, y: number ) {
			if ( press && Math.hypot( x - press.x, y - press.y ) > PLAYER_ACTION_MENU_CLICK_SLOP ) press.moved = true;
		},
		/*
		================
		release

		True only for a click: a press that never left the slop and is
		released inside it. Any release ends the press.
		================
		*/
		release( x: number, y: number ): boolean {
			const held = press;
			press = null;
			return held !== null && !held.moved &&
				Math.hypot( x - held.x, y - held.y ) <= PLAYER_ACTION_MENU_CLICK_SLOP;
		},
		/*
		================
		cancel
		================
		*/
		cancel() {
			press = null;
		}
	};
}

/*
================
playerActionMenuRect

The menu's plate at a click point (UI pixels), clamped inside the
screen: the name header, then one row per entry, inside the padding.
================
*/
export function playerActionMenuRect(
	anchorX: number,
	anchorY: number,
	entryCount: number,
	screenWidth: number,
	screenHeight: number
): UiRect {
	const height = PLAYER_ACTION_MENU_PADDING * 2 + PLAYER_ACTION_MENU_HEADER_HEIGHT +
		entryCount * PLAYER_ACTION_MENU_ROW_HEIGHT;
	const x = Math.max( 0, Math.min( Math.round( anchorX ), Math.max( 0, screenWidth - PLAYER_ACTION_MENU_WIDTH ) ) );
	const y = Math.max( 0, Math.min( Math.round( anchorY ), Math.max( 0, screenHeight - height ) ) );
	return [ x, y, PLAYER_ACTION_MENU_WIDTH, height ];
}
