/*
===========================================================================

step-draw.ts - the frame's draw steps, bound to one step's frame

ui.ts still draws some windows itself, with positional calls. This binds
the frame owner's functions to the step's frame and item slots once, so
those calls stay short and ui.ts keeps no wrapper of its own. A window in
its own module draws through its paint interface instead.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import type {
	AuthoredFormPaint,
	CloseControlId,
	UiAuthoredFrame,
	UiWindowMark,
	WindowOpsPaint
} from "./frame-contract";
import type { HudDrawPrimitives } from "../hud/hud-draw";
import type { HudItemSlotContext } from "../hud/hud-view";

type Color = UiQuad["color"];

/*
================
StepPaint

The frame owner's functions this binds. frame.ts is ui.ts's own module, so
ui.ts lends it, as it does to the HUD (hud-draw.ts).
================
*/
export interface StepPaint extends HudDrawPrimitives {
	windowOrigin(
		frame: UiAuthoredFrame,
		spec: {
			name: string;
			initial: UiRect;
			id: string;
			options: { drag?: UiRect; nativeExtent?: readonly [number, number]; };
		}
	): UiRect;
	endWindow( frame: UiAuthoredFrame, mark: UiWindowMark, owner: string, source: UiRect | undefined ): void;
	windowBox: WindowOpsPaint["windowBox"];
	paintWindowOps: WindowOpsPaint["paintWindowOps"];
	comboBox: AuthoredFormPaint["comboBox"];
	nativePage: AuthoredFormPaint["nativePage"];
	nativeSpin: AuthoredFormPaint["nativeSpin"];
	label( frame: UiAuthoredFrame, spec: { value: string; x: number; y: number; color: Color; clip: UiRect; } ): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: TabStyle; }
	): void;
	equipmentOverlay(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { item: InventoryItem | undefined; r: UiRect; }
	): void;
	nativeItem(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; item: SlotItem; r: UiRect; disabled: boolean; selected: boolean; }
	): void;
}

// A tab's art family, its state, and how far its caption stays off its sides.
interface TabStyle {
	readonly family: string;
	readonly disabled?: boolean;
	readonly busy?: boolean;
	readonly client?: UiRect;
}

// What an item slot shows of its item, or nothing in an empty slot.
type SlotItem = { readonly icon?: string; readonly name?: string; readonly quantity?: number; } | undefined;

/*
================
createStepDraw
================
*/
export function createStepDraw( frame: UiAuthoredFrame, draw: StepPaint, items: HudItemSlotContext ) {
	/*
	================
	windowOrigin
	================
	*/
	function windowOrigin(
		name: string,
		initial: UiRect,
		id = "window-drag:" + name,
		options: { drag?: UiRect; nativeExtent?: readonly [number, number]; } = {}
	) {
		return draw.windowOrigin( frame, { name, initial, id, options } );
	}

	/*
	================
	rect
	================
	*/
	function rect(
		r: UiRect,
		color: Color,
		textureId = "",
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return draw.rect( frame, { r, color, textureId, uv, clip } );
	}

	/*
	================
	image
	================
	*/
	function image(
		r: UiRect,
		path: string,
		color: Color = frame.white,
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return draw.image( frame, { r, path, color, uv, clip } );
	}

	/*
	================
	paintWindowOps
	================
	*/
	function paintWindowOps( ops: readonly WindowOp[] ) {
		return draw.paintWindowOps( frame, ops );
	}

	/*
	================
	label
	================
	*/
	function label(
		value: string,
		x: number,
		y: number,
		color: Color = frame.white,
		clip: UiRect = frame.full
	) {
		return draw.label( frame, { value, x, y, color, clip } );
	}

	/*
	================
	beginWindow
	================
	*/
	function beginWindow() {
		return draw.beginWindow( frame );
	}

	/*
	================
	endWindow
	================
	*/
	function endWindow(
		mark: UiWindowMark,
		owner = "primary",
		source?: UiRect
	) {
		return draw.endWindow( frame, mark, owner, source );
	}

	/*
	================
	windowBox
	================
	*/
	function windowBox( title: string, x: number, y: number, width: number, height: number, tile?: string ) {
		return draw.windowBox( frame, { title, x, y, width, height, tile } );
	}

	/*
	================
	button
	================
	*/
	function button(
		id: string,
		value: string,
		x: number,
		y: number,
		width = 120,
		disabled = false,
		selected = false,
		clientTop?: number
	) {
		return draw.button( frame, { id, value, x, y, width, disabled, selected, clientTop } );
	}

	/*
	================
	closeButton
	================
	*/
	function closeButton( x: number, y: number, id: CloseControlId ) {
		return draw.closeButton( frame, x, y, id );
	}

	/*
	================
	authoredImage
	================
	*/
	function authoredImage(
		node: AuthoredControl,
		ox: number,
		oy: number,
		path = node.texture,
		fraction = 1,
		tint: Color = frame.white
	) {
		return draw.authoredImage( frame, { node, ox, oy, path, fraction, tint } );
	}

	/*
	================
	authoredText
	================
	*/
	function authoredText(
		node: AuthoredControl,
		ox: number,
		oy: number,
		value: string,
		clipToControl: boolean | "clip" = false,
		fontStyle = 0
	) {
		return draw.authoredText( frame, { node, ox, oy, value, clipToControl, fontStyle } );
	}

	/*
	================
	comboBox
	================
	*/
	function comboBox( r: UiRect, id: string, label: string, value: string, disabled = false ) {
		return draw.comboBox( frame, { r, id, label, value, disabled } );
	}

	/*
	================
	authoredButton
	================
	*/
	function authoredButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		label: string,
		disabled = false
	) {
		return draw.authoredButton( frame, { node, ox, oy, id, label, disabled } );
	}

	/*
	================
	authoredLabeledButton
	================
	*/
	function authoredLabeledButton(
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled = false
	) {
		return draw.authoredLabeledButton( frame, { node, ox, oy, id, caption, disabled } );
	}

	/*
	================
	authoredChrome
	================
	*/
	function authoredChrome( node: AuthoredControl, ox: number, oy: number ) {
		return draw.authoredChrome( frame, { node, ox, oy } );
	}

	/*
	================
	nativePage
	================
	*/
	function nativePage( layout: AuthoredLayout, px: number, py: number, exclude: readonly number[] = [] ) {
		return draw.nativePage( frame, { layout, px, py, exclude } );
	}

	/*
	================
	nativeFrame
	================
	*/
	function nativeFrame(
		node: AuthoredControl,
		px: number,
		py: number,
		caption: string,
		closeId: CloseControlId
	) {
		draw.nativeFrame( frame, { node, px, py, caption, closeId } );
	}

	/*
	================
	nativeTab
	================
	*/
	function nativeTab(
		id: string,
		caption: string,
		r: UiRect,
		selected: boolean,
		style: TabStyle
	) {
		draw.nativeTab( frame, { id, caption, r, selected, style } );
	}

	/*
	================
	equipmentOverlay
	================
	*/
	function equipmentOverlay(
		item: InventoryItem | undefined,
		r: UiRect
	) {
		draw.equipmentOverlay( frame, items, { item, r } );
	}

	/*
	================
	itemEffects
	================
	*/
	function itemEffects( id: string, owned: InventoryItem, r: UiRect ) {
		draw.itemEffects( frame, items, { id, owned, r } );
	}

	/*
	================
	nativeItem
	================
	*/
	function nativeItem(
		id: string,
		item: SlotItem,
		r: UiRect,
		disabled = false,
		selected = false
	) {
		draw.nativeItem( frame, items, { id, item, r, disabled, selected } );
	}

	/*
	================
	itemCount
	================
	*/
	function itemCount(
		item:
			| { readonly quantity?: number; readonly typeFlags?: number; readonly refObjId?: number; }
			| undefined,
		r: UiRect
	) {
		draw.itemCount( frame, items, { item, r } );
	}

	/*
	================
	nativeSpin
	================
	*/
	function nativeSpin(
		node: AuthoredControl,
		px: number,
		py: number,
		previous: string,
		next: string,
		page: number,
		pages: number
	) {
		draw.nativeSpin( frame, { node, px, py, previous, next, page, pages } );
	}

	return {
		authoredButton,
		authoredChrome,
		authoredImage,
		authoredLabeledButton,
		authoredText,
		beginWindow,
		button,
		closeButton,
		comboBox,
		endWindow,
		equipmentOverlay,
		image,
		itemCount,
		itemEffects,
		label,
		nativeFrame,
		nativeItem,
		nativePage,
		nativeSpin,
		nativeTab,
		paintWindowOps,
		rect,
		windowBox,
		windowOrigin
	};
}
