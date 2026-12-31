/*
===========================================================================

extended-quickslot-placement.ts - where the extended quickslot bar stands

Owns the bar's origin, moved here out of ui.ts. Two kinds of spot:

  - the player's own: a drag, or a remembered spot from an earlier
    session at this screen size. It is the only spot persisted;
  - the default: right-aligned in the HUD's right column, under the
    Server Mission gauge's slot and the icon row (right-column-layout.ts),
    recomputed every frame so it follows what stands above it. Where the
    caller names no column (no port-only icon in it, the v1.696 skin with
    no gauge up, the compact layout), the default is the native spot. A bar that would
    end below the screen there, or on the main skill bar, stands in the
    free lane between the chat and the column instead.

The player's spot is free, like any window's: the bar stands wherever it
was dropped, over the quest tracker too, and the tracker keeps its own
spot instead of stepping below it (columnBar; owner, 2026-12-12: the
tracker had stepped under a remembered bar into the message lines, and
a bar that snapped back under the tracker read as a collision).

Before the column, ui.ts cached the default as though it were the
player's own spot and saved it with the window positions, so a player
who never moved the bar kept the spot that overlapped the macro icon. A
remembered spot equal to the native default is read as unplaced: it
lands there again whenever the column is empty.

===========================================================================
*/
import { VIEWPORT_MINIMAP_INSET } from "@/engine/foundation/ui/flagwar-timer-plate";
import { DESKTOP_WIDTH } from "@/engine/foundation/ui/layout";
import { QUEST_TRACKER_WIDTH } from "@/engine/foundation/ui/quest-list";
import { barOrigin, COLUMN_GAP } from "./right-column-layout";

// The native default spot (CGInterface_ShowExtendedQuickSlot 0x69e330,
// no remembered position): the bar's right edge 0x1a from the screen's
// right edge, its top at 0xb5.
const NATIVE_RIGHT_INSET = 0x1a;
const NATIVE_TOP = 0xb5;
// Port-only: the inset of a bar beside the column, clear of the column's
// widest member, the quest tracker at the screen's edge.
const BESIDE_COLUMN_INSET = QUEST_TRACKER_WIDTH + COLUMN_GAP;
// Port-only: what such a bar leaves free for the main skill bar under it,
// the taller of its two skins (under-bar-hud.ts, LATER_UNDERBAR_HEIGHT).
const MAIN_BAR_ROOM = 68;
// The chat's right edge: its tabs and lines take the pointer up to here
// (chat-layout.ts, 399 wide from the screen's left).
const CHAT_RIGHT = 400;
// The compact layout's default: horizontally centred at this y, and the
// band top the compact fit measures from.
const COMPACT_TOP = 80;
// A drag keeps this much of the bar on the screen.
const DRAG_KEEP = 44;

type Extent = readonly [number, number];
type Origin = readonly [number, number];

/*
================
ExtendedPlacementDeps
================
*/
export interface ExtendedPlacementDeps {
	// The spot remembered for this screen size, once per session (window-placement.ts).
	takeRemembered( width: number, height: number, extent: Extent ): Origin | null;
}

/*
================
ExtendedPlacementDrag

One drag step. compactBandTop is the compact layout's band top, absent
outside the compact layout.
================
*/
export interface ExtendedPlacementDrag {
	readonly width: number;
	readonly height: number;
	readonly extent: Extent;
	readonly compactBandTop?: number;
	readonly dx: number;
	readonly dy: number;
}

/*
================
isNativeDefault
================
*/
function isNativeDefault( spot: Origin, width: number, extent: Extent ): boolean {
	return Math.round( spot[0] ) === Math.round( width - extent[0] - NATIVE_RIGHT_INSET ) &&
		Math.round( spot[1] ) === NATIVE_TOP;
}

/*
================
createExtendedPlacement
================
*/
export function createExtendedPlacement( deps: ExtendedPlacementDeps ) {
	let placed: Origin | null = null;
	let nativeSpot: Origin | null = null;
	// The right column's bottom above the bar this frame; undefined
	// leaves the native default.
	let column: number | undefined;
	// The whole bar's height as last asked for, slots included.
	let barHeight = 0;

	/*
	================
	adopt

	Take the remembered spot once, unless it is the native default.
	================
	*/
	function adopt( width: number, height: number, extent: Extent ) {
		if ( placed ) return;
		const remembered = deps.takeRemembered( width, height, extent );
		if ( remembered && !isNativeDefault( remembered, width, extent ) ) placed = remembered;
	}

	/*
	================
	defaultOrigin

	Under the column, or in the lane beside it where the bar's last slots
	would end below the screen or on the main skill bar (a short window, or
	a long quest tracker). The lane starts right of the chat; in a narrow
	window it reaches over the quest tracker, never over the minimap. A
	window too small for a lane keeps the usual spot.
	================
	*/
	function defaultOrigin( width: number, height: number, extent: Extent ): Origin {
		const under: Origin = column === undefined ?
			[ Math.max( 0, width - extent[0] - NATIVE_RIGHT_INSET ), NATIVE_TOP ] :
			barOrigin( width, column, extent[0] );
		const lowest = height - barHeight, aboveMainBar = lowest - MAIN_BAR_ROOM;
		// The main bar is centred and as wide as the smallest desktop screen.
		const besideMainBar = under[0] >= (width + DESKTOP_WIDTH) / 2;
		if ( under[1] <= (besideMainBar ? lowest : aboveMainBar) ) return under;
		const lane = Math.max( CHAT_RIGHT, width - extent[0] - BESIDE_COLUMN_INSET );
		const laneFits = aboveMainBar >= 0 && lane + extent[0] <= width - VIEWPORT_MINIMAP_INSET;
		return laneFits ? [ lane, aboveMainBar ] : under;
	}

	/*
	================
	compactOrigin
	================
	*/
	function compactOrigin( width: number, height: number, extent: Extent ): Origin {
		if ( !placed ) return [ Math.max( 0, (width - extent[0]) / 2 ), COMPACT_TOP ];
		return [
			Math.max( 0, Math.min( width - extent[0], placed[0] ) ),
			Math.max( 0, Math.min( height - extent[1], placed[1] ) )
		];
	}

	return {
		compactOrigin,
		/*
		================
		origin

		The bar's origin this frame. extent is the header's size: the
		native widget root is sized from header ID10 (548490). fullHeight
		reaches from the header's top to the last slot's bottom.
		================
		*/
		origin( width: number, height: number, extent: Extent, compact: boolean, fullHeight = extent[1] ): Origin {
			barHeight = fullHeight;
			adopt( width, height, extent );
			const x = width - extent[0] - NATIVE_RIGHT_INSET;
			if ( nativeSpot?.[0] !== x ) nativeSpot = [ x, NATIVE_TOP ];
			if ( compact ) return compactOrigin( width, height, extent );
			return placed ?? defaultOrigin( width, height, extent );
		},
		/*
		================
		setColumn
		================
		*/
		setColumn( above: number | undefined ) {
			column = above;
		},
		/*
		================
		drag
		================
		*/
		drag( step: ExtendedPlacementDrag ) {
			const compact = step.compactBandTop !== undefined;
			const origin = compact ?
				compactOrigin( step.width, step.height, step.extent ) :
				placed ?? defaultOrigin( step.width, step.height, step.extent );
			// On compact the renderer fits the bar into a band of this
			// height; storing a lower spot would strand the drag in a dead
			// zone the fit pulls back from.
			const yLimit = compact ?
				step.height - Math.max( 1, step.compactBandTop! - COMPACT_TOP ) :
				step.height - DRAG_KEEP;
			placed = [
				Math.max( 0, Math.min( step.width - DRAG_KEEP, origin[0] + step.dx ) ),
				Math.max( 0, Math.min( Math.max( 0, yLimit ), origin[1] + step.dy ) )
			];
		},
		/*
		================
		fit

		Keep the player's spot on a smaller screen.
		================
		*/
		fit( width: number, height: number, extent: Extent ) {
			if ( !placed ) return;
			placed = [ Math.min( placed[0], width - extent[0] ), Math.min( placed[1], height - extent[1] ) ];
		},
		/*
		================
		columnBar

		The bar as the right column's member, which the quest tracker steps
		below: only at its default spot. A player's spot is their own.
		================
		*/
		columnBar<T>( bounds: T | null ): T | null {
			return placed ? null : bounds;
		},
		/*
		================
		reset

		A new screen size's remembered spots replace this one.
		================
		*/
		reset() {
			placed = null;
			nativeSpot = null;
		},
		/*
		================
		saveOrigin

		The native position writer repeats the previous window's coordinates
		for an absent entry. Supply the native default for an untouched bar
		so a guide position cannot pin it on the next login. adopt treats
		that default as unplaced and follows the right column again.
		================
		*/
		saveOrigin(): Origin | null {
			return placed ?? nativeSpot;
		},
		/*
		================
		position

		The player's own spot, absent while following the column.
		================
		*/
		position(): Origin | null {
			return placed;
		}
	};
}
