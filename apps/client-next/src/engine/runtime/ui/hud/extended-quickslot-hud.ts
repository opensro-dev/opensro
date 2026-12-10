/*
===========================================================================

extended-quickslot-hud.ts - draw the extended quickslot bar and its options

===========================================================================
*/
import type { UiControl, UiRect } from "@/engine/contracts/ui";
import { authoredPaintOrder, authoredRect, type AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import { extendedSlot } from "@/engine/foundation/gameplay/quickslots";
import { nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { createHudDraw } from "./hud-draw";
import { createExtendedQuickslotV1696 } from "./extended-quickslot-v1696";
import type { InterfaceSkin } from "./interface-skin";
import type { V1696HudData } from "./v1696-resources";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { QuickSlot } from "@/engine/foundation/gameplay/quickslots";
import type { UiEvent } from "@/engine/contracts/ui";

// Asset root for extended options checkbox art.
const ROOT = "Media/";

// Authored extended layout selection and control IDs.
const LAYOUTS_PER_ORIENTATION = 2;
// Authored extended-bar header control ID.
const HEADER_ID = 10;
// First authored extended slot-frame control ID.
const FIRST_FRAME_ID = 20;
// First slot proxy ID of the extended bar (548700 fades the proxies, ids 100-109; 548E70 draws the linked under-bar slot on each).
const FIRST_SLOT_ID = 100;
// Maps the first authored proxy ID to label one.
const SLOT_LABEL_OFFSET = 99;
// First authored header-button control ID.
const FIRST_HEADER_BUTTON_ID = 11;
// Last authored header-button control ID.
const LAST_HEADER_BUTTON_ID = 14;
// Extended options frame layout index.
const OPTIONS_LAYOUT_INDEX = 4;
// First extended-options checkbox control ID.
const FIRST_CHECKBOX_ID = 25;
// Number of extended-options checkboxes.
const CHECKBOX_COUNT = 4;
// Extended-options confirmation control ID.
const CONFIRM_BUTTON_ID = 35;
// Extended-options apply control ID.
const APPLY_BUTTON_ID = 36;
// Native 548700 applies alpha 0x6E to the bar's boards.
const EXTENDED_ALPHA = 110;
// Maximum value of an eight-bit alpha channel.
const COLOR_ALPHA_MAX = 255;
// Rectangle tuple components and the port-only compact/options placement.
const RECT_WIDTH = 2;
// Height component in an authored rectangle tuple.
const RECT_HEIGHT = 3;
// Extended-options panel width for viewport placement.
const OPTIONS_WIDTH = 290;
// Extended-options panel height for viewport placement.
const OPTIONS_HEIGHT = 223;
const LATER_OPTIONS_HEIGHT = 256; // v1.696 ifextquickslotoption
// Divisor used to choose the nearer viewport side.
const VIEWPORT_HALF = 2;
// Port-only top edge of the compact fitting band.
const COMPACT_BAND_TOP = 80;
// Blue component in an RGBA color tuple.
const COLOR_BLUE_INDEX = 2;
// Alpha component in an RGBA color tuple.
const COLOR_ALPHA_INDEX = 3;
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
	extendedOrigin( w: number, h: number, header: AuthoredControl, compact: boolean ): readonly [number, number];
	compactWindowDrag( control: UiControl ): boolean;
	persistQuickslots(): void;
	// Port-only, not native (v1.696 interface, #5118): later bar resources and scoped storage.
	skin: InterfaceSkin;
	v1696: { hud(): V1696HudData | null; };
	loadV1696Quickslots(): unknown;
	saveV1696Quickslots( value: unknown ): void;
	claimAltDigits( on: boolean ): void;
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
	const { beginWindow, authoredImage, authoredButton, nativeFrame, image, authoredLabeledButton, authoredChrome } =
		deps.draw;
	let later: ReturnType<typeof createExtendedQuickslotV1696> | null = null;
	/*
	================
	drawBarNode

	Paint one bar child and preserve its inherited alpha.
	================
	*/
	function drawBarNode(
		frame: UiAuthoredFrame,
		view: HudView,
		node: AuthoredControl,
		ex: number,
		ey: number,
		alpha: number
	): void {
		const { quads } = frame;
		// 548700 sets alpha 0x6E on the bar's own boards and on its slot
		// proxies (ids 100-109), but a proxy draws nothing itself: 548E70
		// moves the linked under-bar slot onto it and renders that slot
		// (A00F20), whose alpha is its own times its real parent's, the
		// opaque under-bar (5405D0 reads 53CF20). Icons stay opaque; only
		// the frames below fade.
		if ( node.id >= FIRST_SLOT_ID ) {
			if ( extOpen ) {
				deps.hotbar.quickSlotCell(
					frame,
					view,
					extendedSlot( node.id - FIRST_SLOT_ID ),
					authoredRect( node, ex, ey ),
					String( node.id - SLOT_LABEL_OFFSET ),
					{ locked: extSlotLock }
				);
			}
			return;
		}
		const firstQuad = quads.length;
		if ( node.id >= FIRST_FRAME_ID ) { if ( extOpen ) authoredImage( frame, node, ex, ey ); }
		else if ( node.id === HEADER_ID ) authoredImage( frame, node, ex, ey );
		else if ( node.id >= FIRST_HEADER_BUTTON_ID && node.id <= LAST_HEADER_BUTTON_ID ) {
			const ids = [ "ext-options", "ext-horizontal", "ext-vertical", "ext-open" ],
				labels = [
					"Extended quickslot options",
					"Horizontal quickslots",
					"Vertical quickslots",
					extOpen ? "Collapse quickslots" : "Expand quickslots"
				];
			authoredButton(
				frame,
				node,
				ex,
				ey,
				ids[node.id - FIRST_HEADER_BUTTON_ID]!,
				labels[node.id - FIRST_HEADER_BUTTON_ID]!
			);
		}
		if ( extTransparent ) {
			for ( let i = firstQuad; i < quads.length; i++ ) {
				const q = quads[i]!;
				quads[i] = {
					...q,
					color: [ q.color[0], q.color[1], q.color[COLOR_BLUE_INDEX], q.color[COLOR_ALPHA_INDEX] * alpha ]
				};
			}
		}
	}
	/*
	================
	drawOptions

	Paint the options frame and controls in authored order.
	================
	*/
	function drawOptions(
		frame: UiAuthoredFrame,
		view: HudView,
		header: AuthoredControl,
		ex: number,
		ey: number
	): void {
		const { hudData } = view;
		if ( !hudData ) return;
		const { w, h, controls } = frame;
		const laterData = later?.ready( !!view.compact ) ? deps.v1696.hud() : null;
		const option = laterData?.layouts.ifextquickslotoption ?? hudData.windows.ifextquickslotoption!,
			frameNode = Object.values(
				laterData?.extended[OPTIONS_LAYOUT_INDEX] ?? hudData.extended[OPTIONS_LAYOUT_INDEX]!
			)[0]!,
			ox = Math.max(
				0,
				Math.min(
					w - OPTIONS_WIDTH,
					extVertical ? (ex < w / VIEWPORT_HALF ? ex + header.rect[RECT_WIDTH] : ex - OPTIONS_WIDTH) : ex
				)
			),
			oy = Math.max(
				0,
				Math.min(
					h - (laterData ? LATER_OPTIONS_HEIGHT : OPTIONS_HEIGHT),
					extVertical ?
						ey :
						ey < h / VIEWPORT_HALF ?
						ey + header.rect[RECT_HEIGHT] :
						ey - (laterData ? LATER_OPTIONS_HEIGHT : OPTIONS_HEIGHT)
				)
			);
		nativeFrame( frame, frameNode, ox, oy, deps.hudCopy( frameNode.text ), "ext-options-close" );
		for ( const node of authoredPaintOrder( option ) ) {
			if ( laterData && node.id === 37 ) {
				deps.draw.authoredText(
					frame,
					node,
					ox,
					oy,
					deps.skin.text( "UIIT_STT_ADD_QUICKSLOT_EXSLOT2", "Extended Slot 2" )
				);
				continue;
			}
			// Port-only, not native (v1.696 interface, #5118): second-bar option joins the existing draft.
			if ( laterData && node.id === 38 ) {
				const r = authoredRect( node, ox, oy ), selected = !!extDraft[4];
				image(
					frame,
					r,
					nativeImageState( ROOT + "interface/ifcommon/com_checkbutton.ddj", selected ? "_on" : "_off" )
				);
				controls.push( { id: "ext-second", label: "Extended Slot 2", kind: "button", rect: r, selected } );
				continue;
			}
			const index = node.id - FIRST_CHECKBOX_ID;
			if ( index >= 0 && index < CHECKBOX_COUNT ) {
				const values = extDraft,
					ids = [ "ext-transparent", "ext-slot-lock", "ext-position-lock", "ext-double" ];
				const r = authoredRect( node, ox, oy ),
					path = nativeImageState(
						ROOT + "interface/ifcommon/com_checkbutton.ddj",
						values[index] ? "_on" : "_off"
					);
				image( frame, r, path );
				controls.push( {
					id: ids[index]!,
					label: [
						"Transparency",
						"Lock shortcuts",
						"Lock position",
						"Two rows or columns"
					][index]!,
					kind: "button",
					rect: r,
					selected: values[index]
				} );
			} else if ( node.id === CONFIRM_BUTTON_ID || node.id === APPLY_BUTTON_ID ) {
				authoredLabeledButton(
					frame,
					node,
					ox,
					oy,
					node.id === CONFIRM_BUTTON_ID ? "ext-options-ok" : "ext-options-apply",
					deps.hudCopy( node.text )
				);
			} else authoredChrome( frame, node, ox, oy );
		}
	}
	// The bar's last drawn rect (bounds()).
	let drawn: UiRect | null = null;
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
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
			if ( laterHeader ) drawn = layoutBounds( laterLayout, deps.extendedOrigin( w, h, laterHeader, false ) );
			if ( extOptions ) {
				const layout = deps.v1696.hud()!
					.extended[Number( extVertical ) * LAYOUTS_PER_ORIENTATION + Number( extDouble )]!;
				const header = Object.values( layout ).find( node => node.id === HEADER_ID )!;
				const [ex, ey] = deps.extendedOrigin( w, h, header, false );
				drawOptions( frame, view, header, ex, ey );
			}
			return;
		}
		later?.dismiss();
		if ( laterWasActive ) extOptions = false;
		laterWasActive = false;
		const compactMark = beginWindow( frame );
		const layout = hudData.extended[Number( extVertical ) * LAYOUTS_PER_ORIENTATION + Number( extDouble )]!;
		const header = Object.values( layout ).find( n => n.id === HEADER_ID )!;
		const [ex, ey] = deps.extendedOrigin( w, h, header, !!compact ),
			alpha = extTransparent ? EXTENDED_ALPHA / COLOR_ALPHA_MAX : 1;
		drawn = layoutBounds( layout, [ ex, ey ] );
		controls.push( {
			id: "ext-drag",
			label: "Move extended quickslot bar",
			kind: "button",
			rect: authoredRect( header, ex, ey ),
			draggable: !extPositionLock
		} );
		for ( const node of authoredPaintOrder( layout ) ) {
			drawBarNode( frame, view, node, ex, ey, alpha );
		}
		if ( extOptions ) {
			drawOptions( frame, view, header, ex, ey );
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
	return {
		draw,
		// The bar's rect as last drawn, or null: the Server Mission gauge
		// steps aside from it (server-event-hud.ts serverEventLayout).
		bounds: (): UiRect | null => drawn,
		activate,
		state: options,
		localRows: () => later?.localRows() ?? EMPTY_LOCAL_ROWS,
		localBinding: ( slot: number, game: GameplayState ) => later?.localBinding( slot, game ) ?? null,
		setLocal: ( binding: QuickSlot ) => later?.setLocal( binding ),
		// Port-only, not native (v1.696 interface, #5118): expose second-bar shortcuts without allocating off.
		altSlot: ( key: number ) => later?.altSlot( key ) ?? null,
		skinChanged: () => later?.syncClaim(),
		extPage: () => later?.extPage() ?? 0,
		skinSlotCount: () => later?.skinSlotCount() ?? 51,
		event: ( event: UiEvent ) => later?.event( event ) ?? false,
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
