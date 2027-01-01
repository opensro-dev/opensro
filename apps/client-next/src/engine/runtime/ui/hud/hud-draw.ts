/*
===========================================================================

hud-draw.ts - frame-first helpers shared by HUD owners

===========================================================================
*/
import type { UiRect, UiQuad, UiControl } from "@/engine/contracts/ui";
import { authoredRect, type AuthoredControl } from "@/engine/foundation/ui/authored-layout";
import type { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import type { UiAuthoredFrame, CloseControlId, LabelFit, TickBox } from "../frame/frame-contract";
import type { HudItemSlotContext } from "./hud-view";
import { gaugeFill } from "@/engine/foundation/ui/progression-bars";
import type { createGaugePresentation } from "./progression-bars";
import type { BuffViewerIcon } from "@/engine/foundation/ui/buff-viewer";
import type { InventoryItem } from "@/engine/contracts/gameplay";

// Default opaque white tint, as used by the UI frame.
const WHITE = [ 1, 1, 1, 1 ] as const;
// Default width of a frame button.
const DEFAULT_BUTTON_WIDTH = 120;
/*
================
HudSection
================
*/
type HudSection = { quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; };

/*
================
HudDrawPrimitives

The coordinator lends the frame owner’s drawing operations once.
================
*/
export interface HudDrawPrimitives {
	buffViewer(
		frame: UiAuthoredFrame,
		spec: { prefix: string; icons: readonly BuffViewerIcon[]; ox: number; oy: number; }
	): void;
	rect(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; uv?: UiRect; clip?: UiRect; }
	): void;
	image(
		frame: UiAuthoredFrame,
		spec: { r: UiRect; path: string; color?: UiQuad["color"]; uv?: UiRect; clip?: UiRect; }
	): void;
	button(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			value: string;
			x: number;
			y: number;
			width?: number;
			disabled?: boolean;
			selected?: boolean;
			clientTop?: number;
		}
	): void;
	beginWindow( frame: UiAuthoredFrame ): readonly [number, number, number, number];
	closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ): void;
	authoredImage(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			path?: string;
			fraction?: number;
			tint?: UiQuad["color"];
		}
	): void;
	labelFit(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; room: UiRect; values: readonly string[]; }
	): LabelFit | undefined;
	drawLabelFit( frame: UiAuthoredFrame, fit: LabelFit ): void;
	authoredText(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			ox: number;
			oy: number;
			value: string;
			clipToControl?: boolean | "clip";
			fontStyle?: number;
		}
	): void;
	authoredSkillPoints(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; points: number; }
	): void;
	authoredButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; label: string; disabled?: boolean; }
	): void;
	authoredLabeledButton(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; ox: number; oy: number; id: string; caption: string; disabled?: boolean; }
	): void;
	authoredChrome( frame: UiAuthoredFrame, spec: { node: AuthoredControl; ox: number; oy: number; } ): void;
	tickBox( frame: UiAuthoredFrame, line: TickBox ): void;
	nativeFrame(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; px: number; py: number; caption: string; closeId: CloseControlId; }
	): void;
	itemEffects(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: { id: string; owned: InventoryItem; r: UiRect; }
	): void;
	itemCount(
		frame: UiAuthoredFrame,
		slots: HudItemSlotContext,
		spec: {
			item: { readonly quantity?: number; readonly typeFlags?: number; readonly refObjId?: number; } | undefined;
			r: UiRect;
		}
	): void;
}

/*
================
createHudDraw
================
*/
export function createHudDraw( primitives: HudDrawPrimitives, gauges: ReturnType<typeof createGaugePresentation> ) {
	/*
	================
	authoredGauge
	================
	*/
	function authoredGauge(
		frame: UiAuthoredFrame,
		slot: string,
		identity: number,
		node: AuthoredControl,
		ox: number,
		oy: number,
		fraction: number
	) {
		const { paths, resources, quads, full } = frame;
		const value = gauges.read( slot, identity, fraction );
		if ( !node.texture ) return;
		paths.push( node.texture );
		if ( resources.has( node.texture ) ) {
			quads.push(
				...gaugeFill( authoredRect( node, ox, oy ), node.uv, node.texture, value.current, value.target, full )
			);
		}
	}

	/*
	================
	buffViewer
	================
	*/
	function buffViewer(
		frame: UiAuthoredFrame,
		prefix: string,
		icons: readonly BuffViewerIcon[],
		ox: number,
		oy: number
	) {
		return primitives.buffViewer( frame, { prefix, icons, ox, oy } );
	}

	/*
	================
	rect
	================
	*/
	function rect(
		frame: UiAuthoredFrame,
		r: UiRect,
		color: readonly [number, number, number, number],
		textureId = "",
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return primitives.rect( frame, { r, color, textureId, uv, clip } );
	}

	/*
	================
	retainedHud
	================
	*/
	function retainedHud(
		frame: UiAuthoredFrame,
		cache: ReturnType<typeof createRetainedLayout<HudSection>>,
		key: readonly unknown[],
		build: () => void
	) {
		const product = cache.read( key, () => {
			const q = frame.quads.length, c = frame.controls.length, b = frame.blocks.length, p = frame.paths.length;
			build();
			return {
				quads: frame.quads.splice( q ),
				controls: frame.controls.splice( c ),
				blocks: frame.blocks.splice( b ),
				paths: frame.paths.splice( p )
			};
		} );
		frame.quads.push( ...product.quads );
		frame.controls.push( ...product.controls );
		frame.blocks.push( ...product.blocks );
		frame.paths.push( ...product.paths );
	}

	/*
	================
	authoredImage
	================
	*/
	function authoredImage(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		ox: number,
		oy: number,
		path = node.texture,
		fraction = 1,
		tint: UiQuad["color"] = WHITE
	) {
		return primitives.authoredImage( frame, { node, ox, oy, path, fraction, tint } );
	}

	/*
	================
	authoredText
	================
	*/
	function authoredText(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		ox: number,
		oy: number,
		value: string,
		clipToControl: boolean | "clip" = false,
		fontStyle = 0
	) {
		return primitives.authoredText( frame, { node, ox, oy, value, clipToControl, fontStyle } );
	}

	/*
	================
	labelFit
	================
	*/
	function labelFit(
		frame: UiAuthoredFrame,
		spec: { node: AuthoredControl; room: UiRect; values: readonly string[]; }
	) {
		return primitives.labelFit( frame, spec );
	}

	/*
	================
	drawLabelFit
	================
	*/
	function drawLabelFit( frame: UiAuthoredFrame, fit: LabelFit ) {
		primitives.drawLabelFit( frame, fit );
	}

	/*
	================
	authoredSkillPoints
	================
	*/
	function authoredSkillPoints(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		ox: number,
		oy: number,
		points: number
	) {
		return primitives.authoredSkillPoints( frame, { node, ox, oy, points } );
	}

	/*
	================
	authoredButton
	================
	*/
	function authoredButton(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		label: string,
		disabled = false
	) {
		return primitives.authoredButton( frame, { node, ox, oy, id, label, disabled } );
	}

	/*
	================
	image
	================
	*/
	function image(
		frame: UiAuthoredFrame,
		r: UiRect,
		path: string,
		color: UiQuad["color"] = WHITE,
		uv: UiRect = [ 0, 0, 1, 1 ],
		clip: UiRect = frame.full
	) {
		return primitives.image( frame, { r, path, color, uv, clip } );
	}

	/*
	================
	button
	================
	*/
	function button(
		frame: UiAuthoredFrame,
		id: string,
		value: string,
		x: number,
		y: number,
		width = DEFAULT_BUTTON_WIDTH,
		disabled = false,
		selected = false,
		clientTop?: number
	) {
		return primitives.button( frame, { id, value, x, y, width, disabled, selected, clientTop } );
	}

	/*
	================
	itemEffects
	================
	*/
	function itemEffects(
		frame: UiAuthoredFrame,
		itemSlots: HudItemSlotContext,
		id: string,
		owned: import("@/engine/contracts/gameplay").InventoryItem,
		r: UiRect
	) {
		primitives.itemEffects( frame, itemSlots, { id, owned, r } );
	}

	/*
	================
	itemCount
	================
	*/
	function itemCount(
		frame: UiAuthoredFrame,
		itemSlots: HudItemSlotContext,
		item: { readonly quantity?: number; readonly typeFlags?: number; readonly refObjId?: number; } | undefined,
		r: UiRect
	) {
		primitives.itemCount( frame, itemSlots, { item, r } );
	}

	/*
	================
	beginWindow
	================
	*/
	function beginWindow( frame: UiAuthoredFrame ) {
		return primitives.beginWindow( frame );
	}

	/*
	================
	closeButton
	================
	*/
	function closeButton( frame: UiAuthoredFrame, x: number, y: number, id: CloseControlId ) {
		primitives.closeButton( frame, x, y, id );
	}

	/*
	================
	authoredLabeledButton
	================
	*/
	function authoredLabeledButton(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		ox: number,
		oy: number,
		id: string,
		caption: string,
		disabled = false
	) {
		return primitives.authoredLabeledButton( frame, { node, ox, oy, id, caption, disabled } );
	}

	/*
	================
	authoredChrome
	================
	*/
	function authoredChrome( frame: UiAuthoredFrame, node: AuthoredControl, ox: number, oy: number ) {
		return primitives.authoredChrome( frame, { node, ox, oy } );
	}

	/*
	================
	tickBox

	The shared check box or radio button (frame/tick-box.ts).
	================
	*/
	function tickBox( frame: UiAuthoredFrame, line: TickBox ) {
		primitives.tickBox( frame, line );
	}

	/*
	================
	nativeFrame
	================
	*/
	function nativeFrame(
		frame: UiAuthoredFrame,
		node: AuthoredControl,
		px: number,
		py: number,
		caption: string,
		closeId: CloseControlId
	) {
		primitives.nativeFrame( frame, { node, px, py, caption, closeId } );
	}
	return {
		authoredGauge,
		buffViewer,
		rect,
		retainedHud,
		authoredImage,
		authoredText,
		labelFit,
		drawLabelFit,
		authoredSkillPoints,
		authoredButton,
		image,
		button,
		itemEffects,
		itemCount,
		beginWindow,
		closeButton,
		authoredLabeledButton,
		authoredChrome,
		tickBox,
		nativeFrame
	};
}
