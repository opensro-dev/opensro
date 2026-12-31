/*
===========================================================================

res-layout.ts - one res_ui layout instance, drawn and clicked

The layout runtime (issue #4245, its stage 2): loads one layout the
asset step published (foundation decodes it), keeps the per-control
state the owner drives - show/hide, text, tint, image, button states,
checked, interaction id, label, hover help, shift, ellipsis, rect - and draws the
whole window into the coordinator's frame. Radio semantics are the
later client's own: a control draws its authored art until the owner
replaces it, and a hidden control hides its whole subtree.

Nine-piece frames draw through foundation's frame ring; root textures draw
as images when no frame is named, and image quads can use UV sub-rectangles.
Tiles repeat, gauges clip their art (a two-sided one over its second
art), bars use left/mid/right pieces, tabs
and radios select faces, 2DAni uses owner-driven frames, and CNIFWnd draws
its frame ring. Text keys resolve through the optional caller lookup.
Buttons and checkboxes retain their existing interaction and face rules.
===========================================================================
*/

import { imageUrlStem, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import type { UiQuad, UiRect, UiControl } from "@/engine/contracts/ui";
import { frameParts, frameRing } from "@/engine/foundation/ui/frame-ring";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import {
	resLayoutUvRect,
	resLayoutGaugeQuad,
	resLayoutBarParts,
	resLayoutBarRects,
	resLayoutAnimationFramePath,
	resLayoutFaceStem,
	resLayoutFrameParts,
	RES_LAYOUT_TYPE_STRETCH,
	STRETCH_DEFAULT_FRAME,
	resLayoutFramePrefix,
	resLayoutImagePath,
	RES_LAYOUT_V1696_IMAGE_ROOT,
	type ResLayout,
	type ResLayoutImages,
	type ResLayoutControl
} from "@/engine/foundation/ui/res-layout";
import type { UiFrame } from "./../frame/frame-contract";

// The .2dt type word selects a class at 0x531f40 (jump table 0x533c9c):
// 0 CNIFMainFrame, 1 CNIFrame, 2 CNIFNormaltile, 3 CNIFStretch,
// 4 CNIFButton, 5 CNIFStatic, 6 CNIFEdit, 7 CNIFTextBox, 8 CNIFSlot,
// 9 CNIFLattice, 10 CNIFGauge, 11 CNIFCheckBox, 12 CNIFComboBox,
// 13 CNIFVerticalScroll, 14 CNIFPageManager, 15 CNIFBarWnd,
// 16 CNIFTabButton, 17 CNIFBothSidesGauge, 18 CNIFWnd, 19 CNIFSlideCtrl,
// 20 CNIFSpinButtonCtrl, 21 CNIF2DAni, 22 CNIFRadioButton,
// 23 CNIFTreeView, 24 CNIFStaticWithPictureClip. Types 0, 1, 2, 3, 4, 5,
// 10, 11, 15, 16, 18, 21 and 22 have draw rules here; the rest draw their
// texture as one image. Type 18 uses a ring only when it names a frame.
export const RES_LAYOUT_TYPE_WINDOW = 0;
export const RES_LAYOUT_TYPE_FRAME = 1;
export const RES_LAYOUT_TYPE_TILE = 2;
export const RES_LAYOUT_TYPE_BUTTON = 4;
export const RES_LAYOUT_TYPE_TEXT = 5;
export const RES_LAYOUT_TYPE_SLOT = 8;
export const RES_LAYOUT_TYPE_CHECKBOX = 11;
export const RES_LAYOUT_TYPE_SCROLLBAR = 13;
export { RES_LAYOUT_TYPE_STRETCH }; // CNIFStretch (foundation/ui/res-layout.ts)
export const RES_LAYOUT_TYPE_EDIT = 6; // CNIFEdit
export const RES_LAYOUT_TYPE_TEXT_BOX = 7; // CNIFTextBox
export const RES_LAYOUT_TYPE_LATTICE = 9; // CNIFLattice
export const RES_LAYOUT_TYPE_GAUGE = 10; // CNIFGauge
export const RES_LAYOUT_TYPE_COMBO_BOX = 12; // CNIFComboBox
export const RES_LAYOUT_TYPE_PAGE_MANAGER = 14; // CNIFPageManager
export const RES_LAYOUT_TYPE_BAR = 15; // CNIFBarWnd
export const RES_LAYOUT_TYPE_TAB = 16; // CNIFTabButton
export const RES_LAYOUT_TYPE_BOTH_SIDES_GAUGE = 17; // CNIFBothSidesGauge
export const RES_LAYOUT_TYPE_WND = 18; // CNIFWnd
export const RES_LAYOUT_TYPE_SLIDER = 19; // CNIFSlideCtrl
export const RES_LAYOUT_TYPE_SPIN = 20; // CNIFSpinButtonCtrl
export const RES_LAYOUT_TYPE_ANIMATION = 21; // CNIF2DAni
export const RES_LAYOUT_TYPE_RADIO = 22; // CNIFRadioButton
export const RES_LAYOUT_TYPE_TREE_VIEW = 23; // CNIFTreeView
export const RES_LAYOUT_TYPE_PICTURE_CLIP = 24; // CNIFStaticWithPictureClip

// A framed root window's flat body, the colour frame.ts windowChrome
// lays under every authored window's ring.
export const RES_LAYOUT_WINDOW_BODY: readonly [number, number, number, number] = [ .06, .075, .065, .96 ];
// The whole texture, for quads that draw an image unclipped.
const FULL_UV: UiRect = [ 0, 0, 1, 1 ];
// A root window's caption box: inset from the window's left, right and top
// edges, one text line high, centred across and top-aligned.
const CAPTION_INSET_X = 10;
const CAPTION_INSET_Y = 7;
const CAPTION_HEIGHT = 12;
const CAPTION_ALIGN = { hAlign: 1, vAlign: 0 } as const;
// A CNIFStatic's text is centred vertically in its rect.
const STATIC_ALIGN = { vAlign: 1 } as const;
// Button faces, and a check box's unchecked and checked art.
const BUTTON_PRESS_FACE = "_press";
const BUTTON_FOCUS_FACE = "_focus";
const CHECK_OFF_FACE = "_off";
const CHECK_ON_FACE = "_on";
// CNIF2DAni frames count from 1 until the owner sets one.
const FIRST_ANIMATION_FRAME = 1;
// The authored colour is an ARGB u32: one byte per channel.
const CHANNEL_MAX = 255;
const ALPHA_SHIFT = 24;
const RED_SHIFT = 16;
const GREEN_SHIFT = 8;
const BLUE_SHIFT = 0;

// The owner's lookup for an authored text key, and a button's state overlay.
type TextLookup = ( key: string, fallback: string ) => string;
type ButtonStates = { readonly focus?: boolean; readonly press?: boolean; };
type ButtonFace = "" | typeof BUTTON_FOCUS_FACE | typeof BUTTON_PRESS_FACE;

// The layout's own image step (the frame contract's plain image rule,
// inline so this owner does not import frame internals: name the path
// for loading, draw only while resident).
function layoutImage(
	frame: UiFrame,
	r: UiRect,
	path: string,
	tint: readonly [number, number, number, number] | null | undefined,
	uv: readonly [number, number, number, number] | null = null
) {
	if ( !path ) return;
	frame.paths.push( path );
	if ( frame.resources.has( path ) ) {
		frame.quads.push( {
			rect: r,
			texture: path,
			uv: uv ?? [ 0, 0, 1, 1 ],
			clip: frame.full,
			color: tint ? [ tint[0] ?? 1, tint[1] ?? 1, tint[2] ?? 1, tint[3] ?? 1 ] : frame.white
		} );
	}
}

/*
================
LayoutImageDraw

Inputs shared by the later image rules, kept off the legacy path.
================
*/
interface LayoutImageDraw {
	readonly frame: UiFrame;
	readonly rect: UiRect;
	readonly stem: string;
	readonly images: ResLayoutImages | null;
	readonly tint: readonly [number, number, number, number] | null | undefined;
	readonly uv: readonly [number, number, number, number] | null;
}
/*
================
drawRootTexture

Port-only, not native (v1.696 interface, #5118): draw an unframed root texture.
================
*/
function drawRootTexture( draw: LayoutImageDraw ) {
	layoutImage( draw.frame, draw.rect, resLayoutImagePath( draw.stem, draw.images ), draw.tint, draw.uv );
}
/*
================
drawGauge

Clip the art to the owner's ratio; the direction is inferred.
================
*/
function drawGauge( draw: LayoutImageDraw, ratio: number ) {
	const quad = resLayoutGaugeQuad( draw.rect, ratio, draw.uv );
	if ( !quad ) return;
	layoutImage( draw.frame, quad.rect, resLayoutImagePath( draw.stem, draw.images ), draw.tint, quad.uv );
}
/*
================
drawBothSidesGauge

CNIFBothSidesGauge (v1.696 client 0x541c70): the second art over the whole
gauge, untinted, then the control's own art over its share.
================
*/
function drawBothSidesGauge( draw: ControlDraw ) {
	layoutImage( draw.frame, draw.rect, resLayoutImagePath( draw.gaugeBack ?? "", draw.images ), null );
	drawGauge( draw, draw.gauge );
}
/*
================
drawBar

CNIFBarWnd 0x538330 resolves the left, middle and right pieces.
================
*/
function drawBar( draw: LayoutImageDraw ) {
	const parts = resLayoutBarParts( draw.stem, draw.images );
	if ( !parts ) {
		layoutImage( draw.frame, draw.rect, resLayoutImagePath( draw.stem, draw.images ), draw.tint, draw.uv );
		return;
	}
	const rects = resLayoutBarRects(
		draw.rect,
		draw.frame.resources.size( parts[0] )?.[0] ?? 0,
		draw.frame.resources.size( parts[2] )?.[0] ?? 0
	);
	for ( let i = 0; i < parts.length; i++ ) layoutImage( draw.frame, rects[i]!, parts[i]!, draw.tint, draw.uv );
}
/*
================
drawFace

Select the caller-driven tab or radio face.
================
*/
function drawFace( draw: LayoutImageDraw, checked: boolean ) {
	layoutImage(
		draw.frame,
		draw.rect,
		resLayoutImagePath( resLayoutFaceStem( draw.stem, checked ), draw.images ),
		draw.tint,
		draw.uv
	);
}
/*
================
drawAnimation

CNIF2DAni 0x54d5b0 selects its caller-driven frame.
================
*/
function drawAnimation( draw: LayoutImageDraw, frame: number ) {
	layoutImage(
		draw.frame,
		draw.rect,
		resLayoutAnimationFramePath( draw.stem, frame, draw.images ),
		draw.tint,
		draw.uv
	);
}
/*
================
drawWndFrame

A child CNIFWnd draws its ring without the root's body or caption.
================
*/
function drawWndFrame( frame: UiFrame, rect: UiRect, stem: string, images: ResLayoutImages | null ) {
	const prefix = resLayoutFramePrefix( stem, images );
	frame.paths.push( ...resLayoutFrameParts( stem, images ) );
	frame.quads.push(
		...frameRing(
			rect,
			frameParts().map( part => nativeImageFile( prefix + part ) ),
			frameParts().map( part => frame.resources.size( nativeImageFile( prefix + part ) ) ),
			frame.full
		)
	);
}

/*
================
ResLayoutWindow

One live layout instance and its owners' view state: which controls
show, and the texts, images, tints, checked flags, interaction ids
and labels the owner armed them with.
================
*/
export interface ResLayoutWindow {
	readonly layout: ResLayout;
	show( key: string, visible?: boolean ): void;
	hide( key: string ): void;
	setText( key: string, text: string | null ): void;
	setTint( key: string, color: readonly [number, number, number, number] | null ): void;
	setImage( key: string, texture: string ): void;
	setStates( key: string, states: ButtonStates | null ): void;
	setChecked( key: string, checked: boolean ): void;
	setGauge( key: string, ratio: number ): void;
	setGaugeBack( key: string, texture: string ): void;
	setFrame( key: string, n: number ): void;
	setId( key: string, id: string ): void;
	setLabel( key: string, label: string | null ): void;
	setHelp( key: string, help: string | null ): void;
	setShift( key: string, dx: number, dy: number ): void;
	setEllipsis( key: string, ellipsis: boolean ): void;
	setRect( key: string, rect: readonly [number, number, number, number] ): void;
	control( key: string ): ResLayoutControl | undefined;
	draw( frame: UiFrame, ox: number, oy: number ): void;
}

/*
================
WindowState

One live window's owner-driven state, never shared between windows:
two windows bound to the same layout draw independently. The module
functions below read it; createResLayoutWindow's methods only write it.
================
*/
interface WindowState {
	readonly layout: ResLayout;
	readonly text: TextLookup | undefined;
	readonly uvs: Map<string, readonly [number, number, number, number]>;
	readonly gauges: Map<string, number>;
	readonly gaugeBacks: Map<string, string>;
	readonly frames: Map<string, number>;
	readonly hidden: Map<string, boolean>;
	readonly shifts: Map<string, readonly [number, number]>;
	readonly rects: Map<string, readonly [number, number, number, number]>;
	readonly texts: Map<string, string | null>;
	readonly tints: Map<string, readonly [number, number, number, number] | null>;
	readonly images: Map<string, string>;
	readonly overlays: Map<string, ButtonStates | null>;
	readonly checked: Map<string, boolean>;
	readonly ids: Map<string, string>;
	readonly labels: Map<string, string | null>;
	readonly helps: Map<string, string | null>;
	readonly ellipsis: Set<string>;
}

/*
================
ControlDraw

Everything one control's draw rule reads, resolved once per control
per frame: the image inputs plus the owner's state for this key.
================
*/
interface ControlDraw extends LayoutImageDraw {
	readonly control: ResLayoutControl;
	readonly id: string | undefined;
	readonly label: string | null | undefined;
	readonly help: string | null | undefined;
	// The owner's image, unresolved: a button treats "" as none.
	readonly override: string | undefined;
	readonly checked: boolean;
	readonly gauge: number;
	// A two-sided gauge's second art, which the layout does not name.
	readonly gaugeBack: string | undefined;
	readonly animationFrame: number;
	readonly overlay: ButtonStates | null | undefined;
	readonly ownerText: string | null | undefined;
	readonly lookup: TextLookup | undefined;
	readonly ellipsis: boolean;
}

/*
================
newWindowState
================
*/
function newWindowState( layout: ResLayout, text: TextLookup | undefined ): WindowState {
	const uvs = new Map<string, readonly [number, number, number, number]>();
	for ( const key of layout.order ) {
		const uv = resLayoutUvRect( layout.controls[key]!.uv );
		if ( uv ) uvs.set( key, uv );
	}
	return {
		layout,
		text,
		uvs,
		gauges: new Map(),
		gaugeBacks: new Map(),
		frames: new Map(),
		hidden: new Map(),
		shifts: new Map(),
		rects: new Map(),
		texts: new Map(),
		tints: new Map(),
		images: new Map(),
		overlays: new Map(),
		checked: new Map(),
		ids: new Map(),
		labels: new Map(),
		helps: new Map(),
		ellipsis: new Set()
	};
}

/*
================
isVisible

A control is visible unless the owner hid it or it sits under a hidden
container: hides inherit down the tree.
================
*/
function isVisible( state: WindowState, control: ResLayoutControl ): boolean {
	let node: ResLayoutControl | undefined = control;
	while ( node ) {
		if ( state.hidden.get( node.key ) === true ) return false;
		node = node.parent ? state.layout.controls[node.parent] : undefined;
	}
	return true;
}

/*
================
placedRect

The control's screen rect: authored absolute in layout space, offset to
the draw origin, then the owner's shift.
================
*/
function placedRect( state: WindowState, control: ResLayoutControl, ox: number, oy: number ): UiRect {
	const rect = state.rects.get( control.key ) ?? control.rect;
	const shift = state.shifts.get( control.key );
	return [
		ox + rect[0] - state.layout.root.rect[0] + (shift?.[0] ?? 0),
		oy + rect[1] - state.layout.root.rect[1] + (shift?.[1] ?? 0),
		rect[2],
		rect[3]
	];
}

/*
================
controlDraw
================
*/
function controlDraw(
	state: WindowState,
	frame: UiFrame,
	control: ResLayoutControl,
	ox: number,
	oy: number
): ControlDraw {
	const key = control.key, override = state.images.get( key );
	return {
		frame,
		rect: placedRect( state, control, ox, oy ),
		stem: override ?? control.texture,
		images: state.layout.images,
		tint: state.tints.get( key ),
		uv: state.uvs.get( key ) ?? null,
		control,
		id: state.ids.get( key ),
		label: state.labels.get( key ),
		help: state.helps.get( key ),
		override,
		checked: state.checked.get( key ) === true,
		gauge: state.gauges.get( key ) ?? 0,
		gaugeBack: state.gaugeBacks.get( key ),
		animationFrame: state.frames.get( key ) ?? FIRST_ANIMATION_FRAME,
		overlay: state.overlays.get( key ),
		ownerText: state.texts.get( key ),
		lookup: state.text,
		ellipsis: state.ellipsis.has( key )
	};
}

/*
================
controlText

The owner's text for the control, else its authored text through the
caller's lookup. The authored text is the Korean archive copy.
================
*/
function controlText( draw: ControlDraw ): string {
	const control = draw.control;
	if ( draw.ownerText !== undefined && draw.ownerText !== null ) return draw.ownerText;
	if ( control.textKey && draw.lookup ) return draw.lookup( control.textKey, control.text );
	return control.text;
}

/*
================
hitControl

The click control for one armed control; the owner's label and hover
tooltip ride along only when it set them.
================
*/
function hitControl( draw: ControlDraw, selected?: boolean ): UiControl {
	const id = draw.id!;
	const label = typeof draw.label === "string" && draw.label !== "" ? draw.label : id;
	return {
		id,
		label,
		rect: draw.rect,
		kind: "button" as const,
		...(selected === undefined ? {} : { selected }),
		...(draw.help ? { helpText: draw.help } : {})
	};
}

/*
================
pushHit

Arms the control's click when the owner gave it an interaction id.
================
*/
function pushHit( draw: ControlDraw, selected?: boolean ) {
	if ( draw.id ) draw.frame.controls.push( hitControl( draw, selected ) );
}

/*
================
drawFrameRing

A root, window or frame control's nine-piece ring. The ring never fills
its interior: a framed root window lays the same flat body the authored
windows do (frame.ts windowChrome) under it. Returns whether a ring drew.
================
*/
function drawFrameRing( draw: ControlDraw ): boolean {
	// resLayoutFramePrefix drops the closing ".png"; with it kept, the
	// ring's quads named "mframe_wnd_.pngleft_up.png" (#4417).
	const frame = draw.frame, r = draw.rect, control = draw.control;
	const prefix = resLayoutFramePrefix( control.frame, draw.images );
	if ( !prefix ) return false;
	frame.paths.push( ...resLayoutFrameParts( control.frame, draw.images ) );
	if ( control.parent === null && r[2] > 0 && r[3] > 0 ) {
		frame.quads.push( { rect: r, color: RES_LAYOUT_WINDOW_BODY, texture: "", uv: FULL_UV, clip: frame.full } );
	}
	const sizes = frameParts().map( part => frame.resources.size( nativeImageFile( prefix + part ) ) );
	frame.quads.push(
		...frameRing( r, frameParts().map( part => nativeImageFile( prefix + part ) ), sizes, frame.full )
	);
	return true;
}

/*
================
drawFramed

Root, window and frame controls: the ring, else the unframed root
texture, then a window's caption (the owner replaces the authored one
with setText on the window's key).
================
*/
function drawFramed( draw: ControlDraw ) {
	const control = draw.control, r = draw.rect, frame = draw.frame;
	const ringed = drawFrameRing( draw );
	if ( !ringed && control.texture ) drawRootTexture( { ...draw, stem: control.texture } );
	const caption = controlText( draw );
	if ( control.type !== RES_LAYOUT_TYPE_WINDOW || !caption ) return;
	const box: UiRect = [ r[0] + CAPTION_INSET_X, r[1] + CAPTION_INSET_Y, r[2] - 2 * CAPTION_INSET_X, CAPTION_HEIGHT ];
	frame.quads.push( ...frame.text.quads( caption.trim(), box, frame.full, frame.white, CAPTION_ALIGN ) );
}

/*
================
drawStatic

CNIFStatic: the text in the owner's tint, else the authored colour.
Port-only, not native (v1.696 interface, #5118): a later CNIFStatic
draws its texture under its text.
================
*/
function drawStatic( draw: ControlDraw ) {
	if ( draw.images?.root === RES_LAYOUT_V1696_IMAGE_ROOT ) {
		layoutImage( draw.frame, draw.rect, resLayoutImagePath( draw.stem, draw.images ), draw.tint, draw.uv );
	}
	const value = controlText( draw );
	if ( !value ) return;
	const color = draw.tint ?? controlColor( draw.control.color );
	const overflow = draw.ellipsis ? { overflow: "ellipsis" as const } : {};
	draw.frame.quads.push(
		...draw.frame.text.quads( value, draw.rect, draw.frame.full, color, { ...STATIC_ALIGN, ...overflow } )
	);
}

/*
================
drawTile

A tile's art is authored in the record's frame slot (the importer reads
the two slots apart, scripts/vsro/res_ui_layout.py); the texture slot is
the fallback. A tile with no art in either draws nothing: naming "" for
loading would hold the whole window unadmitted, since an empty path
never becomes resident (frameDraw.unloadedImages).
================
*/
function drawTile( draw: ControlDraw ) {
	const frame = draw.frame;
	const path = resLayoutImagePath( draw.control.frame || draw.control.texture, draw.images );
	if ( !path ) return;
	frame.paths.push( path );
	frame.quads.push( ...normalTile( draw.rect, path, frame.resources.size( path ), frame.full ) );
}

/*
================
drawButton

The owner's state overlay wins; otherwise the frame's press and hover
on this control's id pick the face.
================
*/
function drawButton( draw: ControlDraw ) {
	const frame = draw.frame, id = draw.id;
	const pressed = draw.overlay?.press ?? (frame.pressed === id && id !== undefined);
	const focused = draw.overlay?.focus ?? (!!id && frame.hover === id);
	const stem = draw.override ? draw.override : draw.control.texture;
	const face = pressed ? BUTTON_PRESS_FACE : focused ? BUTTON_FOCUS_FACE : "";
	const path = buttonFacePath( stem, face, draw.images );
	// A pending hover or press must not disable its own control. That drops
	// hover, cancels the request and starts it again under a still pointer.
	// Keep the normal button clickable until the alternate face is ready.
	if ( face && path && !frame.resources.has( path ) ) {
		frame.paths.push( path );
		frame.contentImages.add( path );
		layoutImage( frame, draw.rect, buttonFacePath( stem, "", draw.images ), draw.tint, draw.uv );
	} else layoutImage( frame, draw.rect, path, draw.tint, draw.uv );
	pushHit( draw );
}

/*
================
checkBoxArt

The face's "_on"/"_off" suffix sits just before the extension; only that
one is swapped, so a "_on_disable" face is left as authored.
================
*/
function checkBoxArt( stem: string, checked: boolean ): string {
	const [from, to] = checked ? [ CHECK_OFF_FACE, CHECK_ON_FACE ] : [ CHECK_ON_FACE, CHECK_OFF_FACE ];
	const dot = stem.lastIndexOf( "." );
	const base = dot < 0 ? stem : stem.slice( 0, dot );
	if ( !base.endsWith( from ) ) return stem;
	return base.slice( 0, -from.length ) + to + stem.slice( base.length );
}

/*
================
drawCheckBox

A checked box draws its "_on" art, an unchecked one its "_off" art,
whichever of the two the layout authored: the questlist track box
(com_checkbutton_on.ddj) is authored checked.
================
*/
function drawCheckBox( draw: ControlDraw ) {
	const stem = draw.override ? draw.override : draw.control.texture;
	const art = checkBoxArt( stem, draw.checked );
	if ( draw.checked || stem ) {
		layoutImage( draw.frame, draw.rect, resLayoutImagePath( art, draw.images ), draw.tint, draw.uv );
	}
	pushHit( draw, draw.checked );
}

/*
================
drawWnd

A child CNIFWnd that names a frame draws its ring; one that names none
draws its texture as one image.
================
*/
function drawWnd( draw: ControlDraw ) {
	if ( !draw.control.frame ) {
		drawPlain( draw );
		return;
	}
	drawWndFrame( draw.frame, draw.rect, draw.control.frame, draw.images );
	pushHit( draw );
}

/*
================
drawPlain

Slot, scrollbar and unrecognised controls: their own art (a slot's
children draw immediately after their parent in the window's order).
================
*/
function drawPlain( draw: ControlDraw ) {
	if ( draw.stem ) {
		layoutImage( draw.frame, draw.rect, resLayoutImagePath( draw.stem, draw.images ), draw.tint, draw.uv );
	}
	pushHit( draw );
}

/*
================
drawStretch

A CNIFStretch: the six-piece border native loads from the control's
frame stem (v1.696 CNIFStretchWnd_LoadBorderTexturesFromPrefix 0x5648D0,
v1.150 0x6FAEB0): four corners and the two sides, which also tile the top
and bottom. No mid_* piece is requested, and none ships for these stems.
================
*/
function drawStretch( draw: ControlDraw ) {
	const frame = draw.frame;
	// A CNIFStretch whose layout names no frame stem borrows the black-square
	// border: v1.696 CNIFLayout_CreateControlByType case 3 (0x532842).
	const prefix = resLayoutFramePrefix( draw.control.frame || STRETCH_DEFAULT_FRAME, draw.images );
	const ring = stretchRing(
		draw.rect,
		stretchRingParts().map( part => nativeImageFile( prefix + part ) ),
		frame.resources.size,
		frame.full
	);
	frame.paths.push( ...ring.paths );
	frame.quads.push( ...ring.quads );
	drawPlain( draw );
}

/*
================
drawControl

One control (and nothing else; the window draws children by key order),
by its .2dt class (the type table at the top of the file).
================
*/
function drawControl( draw: ControlDraw ) {
	const type = draw.control.type;
	if ( draw.control.parent === null || type === RES_LAYOUT_TYPE_WINDOW || type === RES_LAYOUT_TYPE_FRAME ) {
		drawFramed( draw );
		return;
	}
	switch ( type ) {
		case RES_LAYOUT_TYPE_TEXT:
			return drawStatic( draw );
		case RES_LAYOUT_TYPE_TILE:
			return drawTile( draw );
		case RES_LAYOUT_TYPE_STRETCH:
			return drawStretch( draw );
		case RES_LAYOUT_TYPE_BUTTON:
			return drawButton( draw );
		case RES_LAYOUT_TYPE_CHECKBOX:
			return drawCheckBox( draw );
		case RES_LAYOUT_TYPE_GAUGE:
			drawGauge( draw, draw.gauge );
			return pushHit( draw );
		case RES_LAYOUT_TYPE_BOTH_SIDES_GAUGE:
			drawBothSidesGauge( draw );
			return pushHit( draw );
		case RES_LAYOUT_TYPE_BAR:
			drawBar( draw );
			return pushHit( draw );
		case RES_LAYOUT_TYPE_TAB:
		case RES_LAYOUT_TYPE_RADIO:
			drawFace( draw, draw.checked );
			return pushHit( draw, draw.checked );
		case RES_LAYOUT_TYPE_ANIMATION:
			drawAnimation( draw, draw.animationFrame );
			return pushHit( draw );
		case RES_LAYOUT_TYPE_WND:
			return drawWnd( draw );
		default:
			return drawPlain( draw );
	}
}

/*
================
drawWindow

Every visible control in the layout's order.
================
*/
function drawWindow( state: WindowState, frame: UiFrame, ox: number, oy: number ) {
	for ( const key of state.layout.order ) {
		const control = state.layout.controls[key]!;
		if ( !isVisible( state, control ) ) continue;
		drawControl( controlDraw( state, frame, control, ox, oy ) );
	}
}

/*
================
createResLayoutWindow

The window's methods only write its state; drawing reads it.
================
*/
export function createResLayoutWindow(
	layout: ResLayout,
	options?: { readonly text?: TextLookup; }
): ResLayoutWindow {
	const state = newWindowState( layout, options?.text );
	return {
		layout,
		show( key, visibleFlag = true ) {
			state.hidden.set( key, !visibleFlag );
		},
		hide( key ) {
			state.hidden.set( key, true );
		},
		setText( key, text ) {
			state.texts.set( key, text );
		},
		setTint( key, color ) {
			state.tints.set( key, color );
		},
		setImage( key, texture ) {
			state.images.set( key, texture );
		},
		setStates( key, states ) {
			state.overlays.set( key, states );
		},
		setChecked( key, checked ) {
			state.checked.set( key, checked );
		},
		setGauge( key, ratio ) {
			state.gauges.set( key, ratio );
		},
		setGaugeBack( key, texture ) {
			state.gaugeBacks.set( key, texture );
		},
		setFrame( key, n ) {
			state.frames.set( key, n );
		},
		setId( key, id ) {
			state.ids.set( key, id );
		},
		setLabel( key, label ) {
			state.labels.set( key, label );
		},
		setHelp( key, help ) {
			state.helps.set( key, help );
		},
		setShift( key, dx, dy ) {
			state.shifts.set( key, [ dx, dy ] );
		},
		setEllipsis( key, flag ) {
			if ( flag ) state.ellipsis.add( key );
			else state.ellipsis.delete( key );
		},
		setRect( key, rect ) {
			state.rects.set( key, [ rect[0], rect[1], rect[2], rect[3] ] );
		},
		control( key ) {
			return layout.controls[key];
		},
		draw( frame, ox, oy ) {
			drawWindow( state, frame, ox, oy );
		}
	};
}

/*
================
controlColor

The authored ARGB u32 to the frame's own channel order.
================
*/
function controlColor( color: number ): UiQuad["color"] {
	const channel = ( shift: number ) => (color >>> shift & CHANNEL_MAX) / CHANNEL_MAX;
	return [ channel( RED_SHIFT ), channel( GREEN_SHIFT ), channel( BLUE_SHIFT ), channel( ALPHA_SHIFT ) ];
}

/*
================
buttonFacePath

A button's art with the requested face, or its authored base when no
face exists (one face is the base art itself).
================
*/
function buttonFacePath( stem: string, face: ButtonFace, images: ResLayoutImages | null ): string {
	if ( !stem ) return "";
	if ( !face ) return resLayoutImagePath( stem, images );
	return resLayoutImagePath( imageUrlStem( stem.toLowerCase() ) + face, images );
}
