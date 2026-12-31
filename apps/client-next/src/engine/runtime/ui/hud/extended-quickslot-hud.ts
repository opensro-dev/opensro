/*
===========================================================================

extended-quickslot-hud.ts - draw the extended quickslot bar and its options

===========================================================================
*/
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import { authoredRect, type AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { extendedSlot } from "@/engine/foundation/gameplay/quickslots";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { createHudDraw } from "./hud-draw";
import { createExtendedQuickslotV1696 } from "./extended-quickslot-v1696";
import { createQuickslotBarPaint, type QuickslotBar } from "./quickslot-bar-paint";
import { type ClickBarHudDeps, createClickBarHud } from "./click-bar-hud";
import { isClickBarSlot } from "@/engine/foundation/ui/click-bar";
import { EXT_FIRST_SLOT, extPageSlot, SERVER_QUICK_SLOT_COUNT } from "@/engine/foundation/ui/under-menu-bar";
import type { ExtendedQuickslotOptions } from "@/engine/foundation/ui/extended-quickslot";
import type { InterfaceSkin } from "./interface-skin";
import type { V1696HudData } from "./v1696-resources";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { QuickSlot } from "@/engine/foundation/gameplay/quickslots";
import type { UiEvent } from "@/engine/contracts/ui";

// Authored extended layout selection and control IDs.
const LAYOUTS_PER_ORIENTATION = 2;
// Authored extended-bar header control ID.
const HEADER_ID = 10;
const LABELS = {
	drag: "Move extended quickslot bar",
	options: "Extended quickslot options",
	horizontal: "Horizontal quickslots",
	vertical: "Vertical quickslots"
} as const;
// Port-only top edge of the compact fitting band.
const COMPACT_BAND_TOP = 80;
// Block-array offset in a window admission mark.
const WINDOW_MARK_BLOCKS_INDEX = 2;

// Position lock index in the extended options draft.
const DRAFT_POSITION_LOCK_INDEX = 2;
// Double-row index in the extended options draft.
const DRAFT_DOUBLE_INDEX = 3;
const EMPTY_LOCAL_ROWS: readonly import("@/engine/foundation/ui/v1696-quickslots").V1696QuickslotRow[] = Object.freeze(
	[]
); // Port-only, not native (v1.696 interface, #5118): shared inactive rows.

/*
================
ExtendedQuickslotHudDeps
================
*/
export interface ExtendedQuickslotHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	hotbar: {
		quickSlotCell(
			frame: UiAuthoredFrame,
			view: HudView,
			slot: number,
			r: UiRect,
			label: string,
			options?: { locked?: boolean; iconAlpha?: number; }
		): void;
	};
	hudCopy( key: string ): string;
	// fullHeight: the bar from its header's top to its last slot's bottom.
	extendedOrigin(
		w: number,
		h: number,
		header: AuthoredControl,
		compact: boolean,
		fullHeight: number
	): readonly [number, number];
	compactWindowDrag( control: UiControl ): boolean;
	persistQuickslots(): void;
	// Port-only, not native (v1.696 interface, #5118): later bar resources and scoped storage.
	skin: InterfaceSkin;
	v1696: { hud(): V1696HudData | null; };
	loadV1696Quickslots(): unknown;
	saveV1696Quickslots( value: unknown ): void;
	claimAltDigits( on: boolean ): void;
	// Port-only, custom: the mouse's own bar shares this owner's slot routing.
	clickBarEnabled(): boolean;
	iconPath: ClickBarHudDeps["iconPath"];
	loadClickBar: ClickBarHudDeps["load"];
	saveClickBar: ClickBarHudDeps["save"];
}

/*
================
createExtendedQuickslotHud
================
*/
export function createExtendedQuickslotHud( deps: ExtendedQuickslotHudDeps ) {
	let extVertical = true,
		extDouble = true,
		extOpen = true,
		extTransparent = true,
		extSlotLock = false,
		extPositionLock = false,
		extOptions = false;
	let extDraft = [ true, false, false, true ];
	let laterWasActive = false; // Port-only, not native (v1.696 interface, #5118): discard only a later options draft.
	const state = {
		get extVertical() {
			return extVertical;
		},
		set extVertical( value: boolean ) {
			extVertical = value;
		},
		get extDouble() {
			return extDouble;
		},
		set extDouble( value: boolean ) {
			extDouble = value;
		},
		get extOpen() {
			return extOpen;
		},
		set extOpen( value: boolean ) {
			extOpen = value;
		},
		get extTransparent() {
			return extTransparent;
		},
		set extTransparent( value: boolean ) {
			extTransparent = value;
		},
		get extSlotLock() {
			return extSlotLock;
		},
		set extSlotLock( value: boolean ) {
			extSlotLock = value;
		},
		get extPositionLock() {
			return extPositionLock;
		},
		set extPositionLock( value: boolean ) {
			extPositionLock = value;
		}
	};
	const paint = createQuickslotBarPaint( deps );
	const clickBar = createClickBarHud( {
		draw: deps.draw,
		hotbar: deps.hotbar,
		hudCopy: deps.hudCopy,
		skin: deps.skin,
		v1696: deps.v1696,
		iconPath: deps.iconPath,
		enabled: deps.clickBarEnabled,
		load: deps.loadClickBar,
		save: deps.saveClickBar
	} );
	// The bar as the shared painter reads it (quickslot-bar-paint.ts).
	const bar: QuickslotBar = {
		prefix: "ext",
		slot: extendedSlot,
		label: part => part === "open" ? (extOpen ? "Collapse quickslots" : "Expand quickslots") : LABELS[part],
		get open() {
			return extOpen;
		},
		get vertical() {
			return extVertical;
		},
		get double() {
			return extDouble;
		},
		get transparent() {
			return extTransparent;
		},
		get slotLock() {
			return extSlotLock;
		},
		get positionLock() {
			return extPositionLock;
		}
	};
	let later: ReturnType<typeof createExtendedQuickslotV1696> | null = null;
	// The bar's last drawn rect (bounds()).
	let drawn: UiRect | null = null;
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
		drawExtended( frame, view );
		clickBar.draw( frame, view );
	}
	/*
	================
	drawExtended
	================
	*/
	function drawExtended( frame: UiAuthoredFrame, view: HudView ): void {
		const { hudData, compact } = view;
		const { w, h, quads, controls, blocks, full } = frame;
		drawn = null;
		if ( !hudData || (compact && compact.overlay !== "extra") ) {
			later?.dismiss();
			if ( laterWasActive ) extOptions = false;
			laterWasActive = false;
			return;
		}
		// Port-only, not native (v1.696 interface, #5118): later desktop layouts own their bars.
		if ( !compact && deps.skin.v1696() && deps.v1696.hud()?.extended.length ) {
			later ??= createExtendedQuickslotV1696( deps, state );
		}
		if ( later?.draw( frame, view ) ) {
			laterWasActive = true;
			const laterLayout = deps.v1696.hud()!
				.extended[Number( extVertical ) * LAYOUTS_PER_ORIENTATION + Number( extDouble )]!;
			const laterHeader = Object.values( laterLayout ).find( node => node.id === HEADER_ID );
			if ( laterHeader ) {
				drawn = layoutBounds(
					laterLayout,
					deps.extendedOrigin( w, h, laterHeader, false, layoutBottom( laterLayout ) )
				);
			}
			if ( extOptions ) {
				const layout = deps.v1696.hud()!
					.extended[Number( extVertical ) * LAYOUTS_PER_ORIENTATION + Number( extDouble )]!;
				const header = Object.values( layout ).find( node => node.id === HEADER_ID )!;
				const [ex, ey] = deps.extendedOrigin( w, h, header, false, layoutBottom( layout ) );
				paint.options( frame, view, { bar, draft: extDraft, later: laterWasActive, header, x: ex, y: ey } );
			}
			return;
		}
		later?.dismiss();
		if ( laterWasActive ) extOptions = false;
		laterWasActive = false;
		const compactMark = deps.draw.beginWindow( frame );
		const layout = hudData.extended[Number( extVertical ) * LAYOUTS_PER_ORIENTATION + Number( extDouble )]!;
		const header = Object.values( layout ).find( n => n.id === HEADER_ID )!;
		const [ex, ey] = deps.extendedOrigin( w, h, header, !!compact, layoutBottom( layout ) );
		drawn = layoutBounds( layout, [ ex, ey ] );
		paint.bar( frame, view, { bar, layout, header, x: ex, y: ey } );
		if ( extOptions ) {
			paint.options( frame, view, { bar, draft: extDraft, later: laterWasActive, header, x: ex, y: ey } );
		}
		if ( compact ) {
			// The fit still scales the group to the band height, but a
			// dragged bar carries its band with it: the band top follows
			// the stored position instead of pinning the bar at 80.
			const bandHeight = Math.max( 1, compact.top - COMPACT_BAND_TOP ),
				bandTop = Math.min( ey, Math.max( 0, h - bandHeight ) );
			fitUiGroup(
				quads,
				controls,
				compactMark[0],
				compactMark[1],
				[ 0, bandTop, w, bandHeight ],
				full,
				{ blocks, firstBlock: compactMark[WINDOW_MARK_BLOCKS_INDEX], disableDrag: deps.compactWindowDrag }
			);
		}
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		const clicked = clickBar.activate( id );
		if ( clicked !== ACTIVATION_NONE ) return clicked;
		const laterResult = later?.activate( id ) ?? ACTIVATION_NONE;
		if ( laterResult !== ACTIVATION_NONE ) return laterResult;
		const laterActive = laterWasActive && deps.skin.v1696();
		if ( id === "ext-open" ) {
			extOpen = !extOpen;
			deps.persistQuickslots();
		} else if ( id === "ext-horizontal" ) {
			extVertical = false;
			deps.persistQuickslots();
		} else if ( id === "ext-vertical" ) {
			extVertical = true;
			deps.persistQuickslots();
		} else if ( id === "ext-options" ) {
			extOptions = !extOptions;
			extDraft = laterActive && later ?
				[ extTransparent, extSlotLock, extPositionLock, extDouble, later.enabled() ] :
				[ extTransparent, extSlotLock, extPositionLock, extDouble ];
		} else if ( id === "ext-second" && laterActive ) extDraft[4] = !extDraft[4];
		else if ( id === "ext-double" ) extDraft[DRAFT_DOUBLE_INDEX] = !extDraft[DRAFT_DOUBLE_INDEX];
		else if ( id === "ext-transparent" ) extDraft[0] = !extDraft[0];
		else if ( id === "ext-slot-lock" ) extDraft[1] = !extDraft[1];
		else if ( id === "ext-position-lock" ) {
			extDraft[DRAFT_POSITION_LOCK_INDEX] = !extDraft[DRAFT_POSITION_LOCK_INDEX];
		} else if ( id === "ext-options-close" ) extOptions = false;
		else if ( id === "ext-options-ok" || id === "ext-options-apply" ) {
			[extTransparent, extSlotLock, extPositionLock, extDouble] = extDraft as [
				boolean,
				boolean,
				boolean,
				boolean
			];
			deps.persistQuickslots();
			if ( laterActive && later ) later.setEnabled( !!extDraft[4] );
			if ( id === "ext-options-ok" ) extOptions = false;
		} else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	options
	================
	*/
	function options() {
		return state;
	}
	/*
	================
	localRows

	Every browser-only shortcut in reach: the v1.696 pages and the Click bar.
	================
	*/
	function localRows() {
		const rows = later?.localRows() ?? EMPTY_LOCAL_ROWS, clicked = clickBar.rows();
		return clicked.length ? [ ...rows, ...clicked ] : rows;
	}
	/*
	================
	skinSlotCount
	================
	*/
	function skinSlotCount() {
		return Math.max( later?.skinSlotCount() ?? SERVER_QUICK_SLOT_COUNT, clickBar.slotEnd() );
	}
	/*
	================
	keySlot

	The slot the extended bar's nth key uses: the v1.696 bar's shown page,
	else the ten native slots.
	================
	*/
	function keySlot( index: number ) {
		const paged = (later?.skinSlotCount() ?? SERVER_QUICK_SLOT_COUNT) > SERVER_QUICK_SLOT_COUNT;
		return paged ? extPageSlot( 1, later!.extPage(), index ) : extendedSlot( index );
	}
	return {
		draw,
		// The bar's rect as last drawn, or null: the Server Mission gauge
		// steps aside from it (server-event-hud.ts serverEventLayout).
		bounds: (): UiRect | null => drawn,
		activate,
		state: options,
		localRows,
		localBinding: ( slot: number, game: GameplayState ) =>
			isClickBarSlot( slot ) ? clickBar.binding( slot, game ) : later?.localBinding( slot, game ) ?? null,
		setLocal: ( binding: QuickSlot ) =>
			isClickBarSlot( binding.slot ) ? clickBar.bind( binding ) : later?.setLocal( binding ),
		// Port-only, not native (v1.696 interface, #5118): expose second-bar shortcuts without allocating off.
		altSlot: ( key: number ) => later?.altSlot( key ) ?? null,
		skinChanged: () => later?.syncClaim(),
		skinSlotCount,
		/*
		================
		preferences

		The bar's look as the browser keeps it; its spot is the placement's.
		================
		*/
		preferences: () => ({
			open: extOpen,
			vertical: extVertical,
			double: extDouble,
			transparent: extTransparent,
			slotLock: extSlotLock,
			positionLock: extPositionLock
		}),
		/*
		================
		restore
		================
		*/
		restore( row: ExtendedQuickslotOptions ) {
			extOpen = row.open;
			extVertical = row.vertical;
			extDouble = row.double;
			extTransparent = row.transparent;
			extSlotLock = row.slotLock;
			extPositionLock = row.positionLock;
		},
		slotLocked: ( slot: number ) =>
			isClickBarSlot( slot ) ? clickBar.locked() : slot >= EXT_FIRST_SLOT && extSlotLock,
		keySlot,
		event: ( event: UiEvent ) => clickBar.event( event ) || (later?.event( event ) ?? false),
		dismiss: () => later?.dismiss()
	};
}

/*
================
layoutBounds

The union of an authored layout's control rects placed at origin.
================
*/
function layoutBounds( layout: Record<string, AuthoredControl>, origin: readonly [number, number] ): UiRect {
	let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
	for ( const node of Object.values( layout ) ) {
		const r = authoredRect( node, origin[0], origin[1] );
		left = Math.min( left, r[0] );
		top = Math.min( top, r[1] );
		right = Math.max( right, r[0] + r[2] );
		bottom = Math.max( bottom, r[1] + r[3] );
	}
	return [ left, top, right - left, bottom - top ];
}

/*
================
layoutBottom

How far an authored layout reaches below its own origin.
================
*/
function layoutBottom( layout: Record<string, AuthoredControl> ): number {
	const bounds = layoutBounds( layout, [ 0, 0 ] );
	return bounds[1] + bounds[3];
}
