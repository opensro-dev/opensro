/*
===========================================================================

extended-quickslot-placement.ts - where the extended quickslot bar stands

Owns the bar's origin, moved here out of ui.ts. Two kinds of spot:

  - the player's own: a drag, or a remembered spot from an earlier
    session at this screen size. It is the only spot persisted;
  - the default: right-aligned in the HUD's right column, under the
    Server Mission gauge's slot and the icon row (right-column-layout.ts),
    recomputed every frame so it follows what stands above it. Where the
    caller names no column (no port-only icon in it, the v1.696 skin, the
    compact layout), the default is the native spot.

A player's spot that reaches into the column's stack (the gauge, the icon
row and the quest tracker, across the tracker's width from the right edge
and down to the column's bottom) shows at the default under it instead:
the tracker keeps its native spot over the bar, and never steps below the
bar into the message lines (owner, 2026-12-12: "it should have been above
the skillbar by default"). The spot itself is kept, and a drag starts from
where the bar shows.

Before the column, ui.ts cached the default as though it were the
player's own spot and saved it with the window positions, so a player
who never moved the bar kept the spot that overlapped the macro icon. A
remembered spot equal to the native default is read as unplaced: it
lands there again whenever the column is empty.

===========================================================================
*/
import { QUEST_TRACKER_WIDTH } from "@/engine/foundation/ui/quest-list";
import { barOrigin } from "./right-column-layout";

// The native default spot (CGInterface_ShowExtendedQuickSlot 0x69e330,
// no remembered position): the bar's right edge 0x1a from the screen's
// right edge, its top at 0xb5.
const NATIVE_RIGHT_INSET = 0x1a;
const NATIVE_TOP = 0xb5;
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
	// The right column's bottom above the bar this frame; undefined
	// leaves the native default.
	let column: number | undefined;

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
	================
	*/
	function defaultOrigin( width: number, extent: Extent ): Origin {
		if ( column === undefined ) return [ Math.max( 0, width - extent[0] - NATIVE_RIGHT_INSET ), NATIVE_TOP ];
		return barOrigin( width, column, extent[0] );
	}

	/*
	================
	yields

	Whether the player's spot reaches into the column's stack.
	================
	*/
	function yields( spot: Origin, width: number, extent: Extent ): boolean {
		if ( column === undefined ) return false;
		return spot[1] < column && spot[0] + extent[0] > width - QUEST_TRACKER_WIDTH;
	}

	/*
	================
	shownOrigin

	The player's spot unless it yields to the column, else the default.
	================
	*/
	function shownOrigin( width: number, extent: Extent ): Origin {
		return placed && !yields( placed, width, extent ) ? placed : defaultOrigin( width, extent );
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
		native widget root is sized from header ID10 (548490).
		================
		*/
		origin( width: number, height: number, extent: Extent, compact: boolean ): Origin {
			adopt( width, height, extent );
			if ( compact ) return compactOrigin( width, height, extent );
			return shownOrigin( width, extent );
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
				shownOrigin( step.width, step.extent );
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
		reset

		A new screen size's remembered spots replace this one.
		================
		*/
		reset() {
			placed = null;
		},
		/*
		================
		position

		The player's own spot, the only one persisted.
		================
		*/
		position(): Origin | null {
			return placed;
		}
	};
}
