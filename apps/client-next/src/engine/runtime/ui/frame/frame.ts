/*
===========================================================================

frame.ts - draw primitives and window admission for one UI frame

UiFrame borrows the current frame's arrays and its UI resource owners.
The authored widgets (statics, labels, buttons and chrome placed by a node
of an if*.txt layout, and the simple message box) draw through the wider
UiAuthoredFrame.
The coordinator retains input and window lifetime; these functions append
draw commands and controls. A complete window is admitted as one unit by
admission.ts, and label fitting lives in label-fit.ts; both are re-exported
here so the coordinator reaches one module.

===========================================================================
*/
import type { WindowBoxSpec } from "@/engine/foundation/ui/window-box";
import type { UiRect, UiQuad } from "@/engine/contracts/ui";
import type { BuffViewerIcon } from "@/engine/foundation/ui/buff-viewer";
import type { CloseControlId, UiAuthoredFrame, UiFrame } from "./frame-contract";
import { frameParts, frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { comboBoxChrome } from "@/engine/foundation/ui/combo-box";
import { buttonAccess, buttonTextColor } from "@/engine/foundation/ui/button-state";
import {
	authoredClientRect,
	authoredPaintOrder,
	authoredRect,
	type AuthoredControl,
	type AuthoredLayout
} from "@/engine/foundation/ui/authored-layout";
import { barChrome, barParts } from "@/engine/foundation/ui/bar";
import { guideTokens, hasSml2Markup } from "@/engine/foundation/ui/guide-content";
import { skillPointReadouts } from "@/engine/foundation/ui/hud-readouts";
import { latticeCells } from "@/engine/foundation/ui/inventory-layout";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { nativeImage, nativeImageFile, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import { NARROW_FONT_INDEX } from "@/engine/foundation/rendering/ui-glyphs";
import { textLines } from "@/engine/foundation/ui/text-lines";
import { messageBoxLines, textMessageBoxLayout } from "@/engine/foundation/ui/text-message-box";

export { beginWindow, endWindow, modalWindow, unloadedImages } from "./admission";
export { EDIT_CARET_WIDTH, textBoard, textEdit } from "./text-edit";
export { tickBox } from "./tick-box";
export { paintScrollbarOp, paintWindowOp, paintWindowOps } from "./window-ops";
import { image, rect, stretchedRect } from "./draw";
import { plateFace, tabCaptionFace } from "@/engine/foundation/ui/caption-face";
import { buttonCaptionFit, type CaptionFit, wrappedLabelBand } from "./label-fit";
import { messageChrome } from "./message-chrome";

export { messageChrome };
export { portWindowTile } from "@/engine/foundation/ui/window-box";
export { image, rect } from "./draw";
export { createGameWindows, markWindow, promptInput } from "./game-windows";
export {
	equipmentOverlay,
	ITEM_SLOT_PREFIXES,
	itemCount,
	itemEffects,
	nativeItem,
	type ItemSlotContext
} from "./item-slot";
export { drawLabelFit, fittedLabel, labelFit } from "./label-fit";

// CIFMainFrame::OnCreate 6F8230 places the caption inside the top border.
const TITLE_LEFT = 10;
const TITLE_TOP = 12;
const TITLE_TRIM = 21;
const TITLE_HEIGHT = 12;
const TITLE_ALIGNMENT = { hAlign: 1, vAlign: 0 } as const;
// Where a sub-frame's title sits in its art's title band: 7 down, but 4 in
// opt_inner_box, whose band is 17 pixels tall (ifoption_audio's own titles).
const SECTION_TITLE_TOP = 7;
const SHORT_BAND_ART = "opt_inner_box_";
const SHORT_BAND_TITLE_TOP = 4;
const SECTION_TITLE_INSET = 10;
const SECTION_TITLE_HEIGHT = 12;
const BUTTON_END = 12; // com_button's rim and rivets, at each side.

/*
================
frameCaption

Draw authored and programmatic titles on the same baseline.
================
*/
export function frameCaption( frame: UiFrame, caption: string, [x, y, width]: UiRect ) {
	const row: UiRect = [ x + TITLE_LEFT, y + TITLE_TOP, width - TITLE_TRIM, TITLE_HEIGHT ];
	frame.quads.push( ...frame.text.quads( caption, row, frame.full, frame.white, TITLE_ALIGNMENT ) );
}

/*
================
windowOrigin
================
*/
export function windowOrigin(
	frame: UiFrame,
	{ name, initial, id = "window-drag:" + name, options = {} }: {
		name: string;
		initial: UiRect;
		id?: string;
		options?: { drag?: UiRect; nativeExtent?: readonly [number, number]; };
	}
) {
	const windowPlacement = frame.windowPlacement, w = frame.w, h = frame.h, controls = frame.controls;
	const r = windowPlacement.frame( id, initial, [ w, h ], options.nativeExtent );
	const drag = options.drag;
	controls.push( {
		id,
		label: name,
		kind: "region",
		draggable: true,
		rect: drag ?
			[ r[0] + drag[0], r[1] + drag[1], drag[2], drag[3] ] :
			[ r[0] + 10, r[1], r[2] - 21, 34 ]
	} );
	return r;
}

/*
================
buffViewer
================
*/
export function buffViewer(
	frame: UiFrame,
	{ prefix, icons, ox, oy }: { prefix: string; icons: readonly BuffViewerIcon[]; ox: number; oy: number; }
) {
	const resources = frame.resources,
		paths = frame.paths,
		controls = frame.controls,
		blocks = frame.blocks,
		white = frame.white;
	for ( const icon of icons ) {
		const r: UiRect = [ ox + icon.x, oy + icon.y, icon.size, icon.size ],
			gauge: UiRect = [ r[0], r[1] + icon.size, icon.size, 4 ];
		for ( const layer of [ icon.path, ...icon.overlay ] ) {
			if ( layer ) {
				paths.push( layer );
				if ( resources.has( layer ) ) rect( frame, { r: r, color: white, textureId: layer } );
			}
		}
		// The first layer is the gauge's empty frame, the rest its filling.
		for ( const [index, layer] of icon.gauge.entries() ) {
			const share = index ? icon.fraction ?? 1 : 1;
			paths.push( layer );
			if ( !resources.has( layer ) ) continue;
			rect( frame, {
				r: [ gauge[0], gauge[1], icon.size * share, gauge[3] ],
				color: white,
				textureId: layer,
				uv: [ 0, 0, share, 1 ]
			} );
		}
		controls.push( {
			id: prefix + icon.id,
			label: icon.label,
			helpSource: icon.helpSource,
			kind: "region",
			rect: r
		} );
		blocks.push( r );
	}
}

/*
================
additiveImage

An effect sheet without alpha, drawn additively: black adds nothing. INFERENCE: the
native effect statics (ga_effect_*, alcm_effect_prepare, alcm_effect_success) are opaque
art, alpha 255 in every texel, so the original can only show them by adding them to what
is behind.
================
*/
export function additiveImage( frame: UiFrame, r: UiRect, path: string, uv: UiRect = [ 0, 0, 1, 1 ] ) {
	const paths = frame.paths, resources = frame.resources, quads = frame.quads, white = frame.white, full = frame.full;
	paths.push( path );
	if ( resources.has( path ) ) {
		quads.push( { rect: r, color: white, texture: path, uv, clip: full, additive: true } );
	}
}

/*
================
label
================
*/
export function label(
	frame: UiFrame,
	{ value, x, y, color = frame.white, clip = frame.full }: {
		value: string;
		x: number;
		y: number;
		color?: UiQuad["color"];
		clip?: UiRect;
	}
) {
	const quads = frame.quads, text = frame.text;
	quads.push(
		...text.quads( value, [ x, y, Math.max( 0, clip[0] + clip[2] - x ), 22 ], clip, color, {
			vAlign: 0
		} )
	);
}

/*
================
windowBox
================
*/
export function windowBox(
	frame: UiFrame,
	{ title, x, y, width, height, tile }: WindowBoxSpec
) {
	const { blocks, quads, resources, full } = frame;
	const r: UiRect = [ x, y, width, height ];
	const parts = nativeFrameParts( frame.chrome.frame );
	blocks.push( r );
	rect( frame, { r: r, color: [ .06, .075, .065, .96 ] } );
	quads.push( ...frameRing( r, parts, parts.map( part => resources.size( part ) ), full ) );
	if ( tile ) {
		frame.paths.push( tile );
		// Below the title row, so the title keeps the frame's own texture,
		// and wide enough to lie under every control: a window's content
		// starts about 14 in, so a tile edge further in shows behind it.
		const body: UiRect = [
			x + WINDOW_TILE_INSET,
			y + WINDOW_TILE_TOP,
			width - 2 * WINDOW_TILE_INSET,
			height - WINDOW_TILE_TOP - WINDOW_TILE_INSET
		];
		quads.push( ...normalTile( body, tile, resources.size( tile ), full ) );
	}
	frameCaption( frame, title, r );
}

/*
================
button
================
*/
export function button(
	frame: UiFrame,
	{ id, value, x, y, width = 120, disabled = false, selected = false, clientTop }: {
		id: string;
		value: string;
		x: number;
		y: number;
		width?: number;
		disabled?: boolean;
		selected?: boolean;
		clientTop?: number;
	}
) {
	const blocks = frame.blocks,
		controls = frame.controls,
		pressed = frame.pressed,
		hover = frame.hover,
		focus = frame.focus,
		resources = frame.resources,
		quads = frame.quads,
		text = frame.text;
	const BUTTON = frame.chrome.button,
		BUTTON_FOCUS = frame.chrome.buttonFocus,
		BUTTON_PRESS = frame.chrome.buttonPress,
		BUTTON_DISABLE = frame.chrome.buttonDisable;
	const r: UiRect = [ x, y, width, 24 ];
	blocks.push( r );
	controls.push( { id, label: value, rect: r, kind: "button", disabled, selected } );
	const down = !disabled && ((pressed === id && hover === id) || selected),
		path = disabled ?
			BUTTON_DISABLE :
			down ?
			BUTTON_PRESS :
			((pressed === null && hover === id) || focus === id) ?
			BUTTON_FOCUS :
			BUTTON;
	if ( [ BUTTON, BUTTON_FOCUS, BUTTON_PRESS, BUTTON_DISABLE ].every( resources.has ) ) {
		stretchedRect( frame, r, path, BUTTON_END );
	}
	quads.push(
		...text.quads(
			value,
			[ x + (down ? 1 : 0), y + (down ? 1 : 0) + (clientTop ?? 0), width, 24 - (clientTop ?? 0) ],
			r,
			buttonTextColor( [ 254 / 255, 251 / 255, 216 / 255, 1 ], buttonAccess( false, disabled ) ),
			{ fontIndex: plateFace( frame.text, value, width ), hAlign: 1, vAlign: clientTop === undefined ? 1 : 0 }
		)
	);
}

/*
================
closeButton
================
*/
export function closeButton( frame: UiFrame, x: number, y: number, id: CloseControlId ) {
	const blocks = frame.blocks,
		controls = frame.controls,
		resources = frame.resources,
		pressed = frame.pressed,
		hover = frame.hover,
		white = frame.white;
	const CLOSE = frame.chrome.close, CLOSE_PRESS = frame.chrome.closePress, CLOSE_FOCUS = frame.chrome.closeFocus;
	const r: UiRect = [ x, y, 16, 16 ];
	blocks.push( r );
	// The one "Close" caption the shipped textuisystem holds is the letter window's;
	// it has no generic UIIT_CTL_CLOSE row (#5281).
	controls.push( { id, label: frame.copy( "UIIT_CTL_LETTER_WINDOWSCLOSE" ), rect: r, kind: "button" } );
	if ( resources.has( CLOSE ) && resources.has( CLOSE_PRESS ) && resources.has( CLOSE_FOCUS ) ) {
		rect( frame, {
			r: r,
			color: white,
			textureId: pressed === id ? CLOSE_PRESS : hover === id ? CLOSE_FOCUS : CLOSE
		} );
	}
}

/*
================
comboBox
================
*/
export function comboBox(
	frame: UiFrame,
	{ r, id, label, value, disabled = false }: {
		r: UiRect;
		id: string;
		label: string;
		value: string;
		disabled?: boolean;
	}
) {
	const resources = frame.resources,
		full = frame.full,
		pressed = frame.pressed,
		hover = frame.hover,
		paths = frame.paths,
		quads = frame.quads,
		text = frame.text,
		white = frame.white,
		controls = frame.controls;
	const chrome = comboBoxChrome(
		r,
		resources.size,
		full,
		!disabled && pressed === id ? 2 : !disabled && hover === id ? 1 : 0
	);
	paths.push( ...chrome.paths );
	quads.push( ...chrome.quads );
	const [left, , width] = chrome.textRect, fontIndex = plateFace( frame.text, value, width + 2 * (left - r[0]) );
	quads.push( ...text.quads( value, chrome.textRect, r, white, { fontIndex, hAlign: 1, vAlign: 1 } ) );
	controls.push( { id, label, rect: r, kind: "button", disabled } );
}

// ============================================================================

// A window body tile starts this far inside the frame's outer edge, over
// the ring's inner half and under the content's 14 margin (the NPC talk
// window's GDR_NPCTALK_BGTILE sits at 20,20 because its content starts
// further in).
const WINDOW_TILE_INSET = 10;
// The tile's top: under the title row (the title sits at 12..24).
const WINDOW_TILE_TOP = 30;
// A label closer than this to its window's left edge has left its window
// (approximately the width of the frame border).
const WINDOW_LABEL_MARGIN = 6;
// A label may pass its box by this much unchanged: the native "Gold" is 26
// pixels in a box of 23.
const LABEL_SLACK = 3;
// How far a label in the narrow face may pass its box.
const LABEL_OVERRUN = 6;
// The lattice cell of CIFLattice art (36 x 36 inventory squares).
const LATTICE_CELL = 36;
// The Yes/No pair's buttons are this wide (52E720).
// 52A0F0: the body text's two alignments, both centre.
const BODY_STYLE = { hAlign: 1, vAlign: 1 } as const;

/*
================
authoredImage
================
*/
export function authoredImage(
	frame: UiAuthoredFrame,
	{ node, ox, oy, path = node.texture, fraction = 1, tint = frame.white }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		path?: string;
		fraction?: number;
		tint?: UiQuad["color"];
	}
) {
	if ( !path ) return;
	const r = authoredRect( node, ox, oy );
	image( frame, {
		r: [ r[0], r[1], r[2] * fraction, r[3] ],
		path,
		color: tint,
		uv: [ node.uv[0], node.uv[1], node.uv[2] * fraction, node.uv[3] ]
	} );
}

/*
================
labelLines

Port-only, not native: the lines and face of an authored label (the static
carries a text key; a value field with an empty authored text keeps the native
fitting) that is wider than its box, or null for one that fits or that no
layout below holds. The first that fits of:
  one line in the narrow face. It may pass the box by a few pixels ("Mag.
  balance", 64 in a box of 58): the space beside it is empty;
  two lines inside the box, in its own face and then the narrow one ("Large"
  over "category" in the consignment window's 43 pixels);
  for a right-aligned label, two lines that use the room to left, its window's
  left margin, split near the middle so that the widest line stays farthest
  from the window's edge.
================
*/
function labelLines(
	frame: UiAuthoredFrame,
	node: AuthoredControl,
	value: string,
	{ box, left }: { box: UiRect; left: number; }
): { lines: readonly string[]; fontIndex: number; } | null {
	const own = node.fontIndex ?? 0, measure = ( line: string, face: number ) => frame.text.run( line, 0, face ).width;
	const width = measure( value, own ), faces = own === 0 ? [ own, NARROW_FONT_INDEX ] : [ own ];
	if ( width <= box[2] + LABEL_SLACK ) return null;
	if ( faces.length > 1 && measure( value, NARROW_FONT_INDEX ) <= box[2] + LABEL_OVERRUN ) {
		return { lines: [ value ], fontIndex: NARROW_FONT_INDEX };
	}
	const pair = ( face: number, wrap: number, room: number ) => {
		const lines = textLines( value, wrap, line => measure( line, face ) );
		// A break inside a word is no wrap.
		const whole = lines.length === 2 && lines.join( " " ) === value;
		return whole && lines.every( line => measure( line, face ) <= room ) ? { lines, fontIndex: face } : null;
	};
	for ( const face of faces ) {
		const fit = pair( face, box[2], box[2] );
		if ( fit ) return fit;
	}
	if ( node.hAlign !== 2 ) return null;
	const room = Math.max( box[2], box[0] + box[2] - left );
	const words = value.split( " " ).map( word => measure( word, own ) );
	const balanced = Math.max( box[2], Math.ceil( width / 2 ), ...words );
	return (balanced < room ? pair( own, balanced, room ) : null) ?? pair( own, room, room );
}

/*
================
authoredText

A static's text in its client rect. clipToControl keeps it inside
that rect: true ends a long line with an ellipsis, "clip" cuts it
at the edge. A static that carries a text key is a label; label
overrides that for a caption or a value its caller lets run past its
box like one (the academy's "80(80)" level in its 19-pixel field).
================
*/
export function authoredText(
	frame: UiAuthoredFrame,
	{ node, ox, oy, value, clipToControl = false, fontStyle = 0, label = node.text !== "" }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		value: string;
		clipToControl?: boolean | "clip";
		fontStyle?: number;
		label?: boolean;
	}
) {
	const quads = frame.quads, paths = frame.paths, text = frame.text, full = frame.full;
	const box = authoredClientRect( node, ox, oy );
	// SML2 markup (843100) renders through the text board's layout, never
	// as plain characters: the Item Mall subtitles and alchemy texts.
	if ( hasSml2Markup( value ) ) {
		// Markup the guide layout cannot read falls back to plain text.
		let tokens: ReturnType<typeof guideTokens> | null = null;
		try {
			tokens = guideTokens( value );
		} catch {
			tokens = null;
		}
		if ( tokens ) {
			const out = text.guide( tokens, box, clipToControl ? box : full, node.color, frame.resources.size );
			quads.push( ...out.quads );
			paths.push( ...out.paths );
			return;
		}
	}
	// A label its caller keeps inside its box (clipToControl, the guild
	// page's "Guild master" before the race mark) wraps too instead of being
	// cut to "Guild ma..." (#3674).
	const fit = clipToControl !== "clip" && label ?
		labelLines( frame, node, value, { box, left: clipToControl ? box[0] : ox + WINDOW_LABEL_MARGIN } ) :
		null;
	if ( fit?.lines.length === 1 ) {
		const at = { fontIndex: fit.fontIndex, fontStyle, hAlign: node.hAlign, vAlign: node.vAlign, label };
		quads.push( ...text.quads( value, box, full, node.color, at ) );
		return;
	}
	if ( fit ) {
		const lineHeight = text.extentHeight( fit.fontIndex ),
			{ top, pitch } = wrappedLabelBand( box, node.room, text.lineInk( fit.fontIndex ) ),
			at = { fontIndex: fit.fontIndex, fontStyle, hAlign: node.hAlign, vAlign: 0 };
		for ( const [index, line] of fit.lines.entries() ) {
			const row: UiRect = [ box[0], top + index * pitch, box[2], lineHeight ];
			quads.push( ...text.quads( line, row, full, node.color, at ) );
		}
		return;
	}
	quads.push(
		...text.quads( value, box, clipToControl ? box : full, node.color, {
			fontIndex: node.fontIndex,
			fontStyle,
			hAlign: node.hAlign,
			vAlign: node.vAlign,
			// A label may run past its box; a value field's text keeps to it.
			label,
			...(clipToControl ?
				{ overflow: clipToControl === "clip" ? "clip" as const : "ellipsis" as const } :
				{})
		} )
	);
}

/*
================
authoredSkillPoints

A skill point count in its static: the first of skillPointReadouts
that fits the static's width (port-only shortening, hud-readouts.ts).
The underbar's GDR_STATIC_SP (48) and the restoration page's
GDR_SKILL_TEXT_SP_NUM (45) overflow at beta counts.
================
*/
export function authoredSkillPoints(
	frame: UiAuthoredFrame,
	{ node, ox, oy, points }: { node: AuthoredControl; ox: number; oy: number; points: number; }
) {
	const room = authoredClientRect( node, ox, oy )[2], readouts = skillPointReadouts( points );
	authoredText( frame, {
		node,
		ox,
		oy,
		value: readouts.find( value => frame.text.run( value, 0, node.fontIndex ).width <= room ) ??
			readouts.at( -1 )!
	} );
}

/*
================
authoredButton
================
*/
export function authoredButton(
	frame: UiAuthoredFrame,
	{ node, ox, oy, id, label, disabled = false, keepsCarry }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		id: string;
		label: string;
		disabled?: boolean;
		keepsCarry?: boolean;
	}
) {
	const pressed = frame.pressed, hover = frame.hover, focus = frame.focus;
	const r = authoredRect( node, ox, oy ), family = frame.buttonFamily( node.texture );
	frame.paths.push( ...family );
	frame.controls.push( { id, label, rect: r, kind: "button", disabled, ...(keepsCarry ? { keepsCarry } : {}) } );
	frame.blocks.push( r );
	const state = disabled ?
		3 :
		pressed === id && hover === id ?
		2 :
		pressed === null && (hover === id || focus === id) ?
		1 :
		0;
	if ( family.every( frame.resources.has ) ) rect( frame, { r, color: frame.white, textureId: family[state]! } );
}

/*
================
authoredLabeledButton
================
*/
export function authoredLabeledButton(
	frame: UiAuthoredFrame,
	{ node, ox, oy, id, caption, disabled = false }: {
		node: AuthoredControl;
		ox: number;
		oy: number;
		id: string;
		caption: string;
		disabled?: boolean;
	}
) {
	const fit = buttonCaptionFit( frame, { node, ox, oy, caption } );
	authoredButton( frame, { node, ox, oy, id, label: fit.label, disabled } );
	drawCaption( frame, { node, ox, oy, fit } );
}

/*
================
authoredCaption

A button's caption, fitted inside its plate (buttonCaptionFit). Windows
that draw their own plate (the party and blocking windows) draw their
caption here too, so every button caption takes the same fit. Returns
the caption shown, the button's accessible label.
================
*/
export function authoredCaption(
	frame: UiAuthoredFrame,
	{ node, ox, oy, caption }: { node: AuthoredControl; ox: number; oy: number; caption: string; }
): string {
	const fit = buttonCaptionFit( frame, { node, ox, oy, caption } );
	drawCaption( frame, { node, ox, oy, fit } );
	return fit.label;
}

/*
================
drawCaption
================
*/
function drawCaption(
	frame: UiAuthoredFrame,
	{ node, ox, oy, fit }: { node: AuthoredControl; ox: number; oy: number; fit: CaptionFit; }
) {
	if ( fit.lines.length === 1 ) {
		authoredText( frame, { node: { ...node, fontIndex: fit.fontIndex }, ox, oy, value: fit.lines[0]! } );
		return;
	}
	// Two lines: their ink centred on the plate (wrappedLabelBand with
	// no room outside it), each line aligned as the caption is.
	const box = authoredClientRect( node, ox, oy ), plate = authoredRect( node, ox, oy ), text = frame.text;
	const font = fit.fontIndex, lineHeight = text.extentHeight( font );
	const { top, pitch } = wrappedLabelBand( plate, [ 0, 0 ], text.lineInk( font ) );
	fit.lines.forEach( ( line, index ) =>
		frame.quads.push(
			...text.quads( line, [ box[0], top + index * pitch, box[2], lineHeight ], frame.full, node.color, {
				fontIndex: font,
				hAlign: node.hAlign,
				vAlign: 0
			} )
		)
	);
}

/*
================
sectionTitle

A sub-frame's title, inside the title band of its own art.
================
*/
function sectionTitle( frame: UiAuthoredFrame, node: AuthoredControl, [x, y, width]: UiRect ) {
	const top = node.texture.includes( SHORT_BAND_ART ) ? SHORT_BAND_TITLE_TOP : SECTION_TITLE_TOP;
	const line: UiRect = [
		x + SECTION_TITLE_INSET,
		y + top,
		width - 2 * SECTION_TITLE_INSET,
		SECTION_TITLE_HEIGHT
	];
	frame.quads.push( ...frame.text.quads( frame.copy( node.text ), line, frame.full, node.color, TITLE_ALIGNMENT ) );
}

/*
================
authoredChrome

One node's own art. Resource sections are reverse-insertion lists
(9BD240), so a page's native child paint order is the reverse of
controlsByName (authoredPaintOrder), not numeric control ID.
================
*/
export function authoredChrome(
	frame: UiAuthoredFrame,
	{ node, ox, oy }: { node: AuthoredControl; ox: number; oy: number; }
) {
	const quads = frame.quads, paths = frame.paths, resources = frame.resources, full = frame.full;
	const PARTS = frame.chrome.parts;
	// CIFScrollManager inherits CIFFrame (6F3830), but some resources omit its skin.
	if ( node.type === "CIFScrollManager" && !node.texture ) return;
	const r = authoredRect( node, ox, oy );
	if (
		node.type === "CIFFrame" || node.type === "CIFSubFrame" || node.type === "CIF_NPCTalk" ||
		node.type === "CIFScrollManager"
	) {
		paths.push( ...PARTS.map( p => nativeImageFile( node.texture + p ) ) );
		quads.push(
			...frameRing(
				r,
				frameParts().map( p => nativeImageFile( node.texture + p ) ),
				PARTS.map( p => resources.size( nativeImageFile( node.texture + p ) ) ),
				full
			)
		);
		if ( node.text ) sectionTitle( frame, node, r );
	} else if ( node.type === "CIFBarWnd" ) {
		const bar = barChrome(
			r,
			barParts().map( part => nativeImageFile( node.texture + part ) ),
			resources.size,
			full
		);
		paths.push( ...bar.paths );
		quads.push( ...bar.quads );
		if ( node.text ) authoredText( frame, { node, ox, oy, value: frame.copy( node.text ) } );
	} else if ( node.type === "CIFStretchWnd" ) {
		const ring = stretchRing(
			r,
			stretchRingParts().map( part => nativeImageFile( node.texture + part ) ),
			resources.size,
			full
		);
		paths.push( ...ring.paths );
		quads.push( ...ring.quads );
	} else if ( node.type === "CIFLattice" ) {
		for (
			const cell of latticeCells(
				r[0],
				r[1],
				Math.floor( r[2] / LATTICE_CELL ),
				Math.floor( r[3] / LATTICE_CELL )
			)
		) {
			const path = nativeImageFile( node.texture + cell.part );
			paths.push( path );
			if ( resources.has( path ) ) {
				rect( frame, { r: cell.rect, color: frame.white, textureId: path } );
			}
		}
	} else if ( node.type === "CIFNormalTile" ) {
		paths.push( node.texture );
		quads.push( ...normalTile( r, node.texture, resources.size( node.texture ), full ) );
	} else if ( node.type === "CIFStatic" || node.type === "CIFPartySlot" ) {
		if ( node.texture ) authoredImage( frame, { node, ox, oy } );
		if ( node.type === "CIFStatic" && node.text ) {
			authoredText( frame, { node, ox, oy, value: frame.copy( node.text ) } );
		}
	} else if ( node.type === "CIFPML" ) {
		const out = frame.text.guide(
			guideTokens( frame.copy( node.text ) ),
			r,
			r,
			node.color,
			resources.size,
			{
				align: node.hAlign === 1 ? "center" : node.hAlign === 2 ? "right" : "left",
				vAlign: node.vAlign
			}
		);
		quads.push( ...out.quads );
		paths.push( ...out.paths );
	}
}

/*
================
nativePage

Every node of a layout in native paint order, except the ids listed.
================
*/
export function nativePage(
	frame: UiAuthoredFrame,
	{ layout, px, py, exclude = [] }: { layout: AuthoredLayout; px: number; py: number; exclude?: readonly number[]; }
) {
	for ( const node of authoredPaintOrder( layout ) ) {
		if ( !exclude.includes( node.id ) ) authoredChrome( frame, { node, ox: px, oy: py } );
	}
}

/*
================
MessageBox

A simple message box's caption, body lines and buttons. single picks
CIFSimpleMessageBox type 0 (Confirm, the yes id) or 2 (Cancel, the no
id); without it the box is type 1 with Yes and No.
================
*/
export interface MessageBox {
	readonly title: string;
	readonly lines: readonly string[];
	readonly yes: string;
	readonly no: string;
	readonly yesDisabled?: boolean;
	readonly single?: "confirm" | "cancel" | undefined;
	// Per drawn line; white where absent. 52E720's SetTextAndResize takes
	// each appended line's own colour (5D3EB0's gold name line).
	readonly colors?: readonly (UiQuad["color"] | null)[];
	// The title's control id: the player can drag the box by it.
	readonly dragId?: string;
	// Port-only: the buttons' own words, a pair on wider buttons.
	readonly words?: readonly [string, string] | undefined;
}

/*
================
messageBoxPlace

The box in the middle, or where the player dragged it.
================
*/
function messageBoxPlace( frame: UiAuthoredFrame, { title, dragId }: MessageBox, widths: readonly number[] ) {
	const middle = textMessageBoxLayout( frame.w, frame.h, widths );
	if ( !dragId ) return middle;
	const [x, y] = windowOrigin( frame, { id: dragId, name: title, initial: middle.frame } );
	return textMessageBoxLayout( frame.w, frame.h, widths, [ x, y ] );
}

/*
================
messageBoxButtons

Each button's control id, words and place.
================
*/
function messageBoxButtons(
	{ copy }: UiAuthoredFrame,
	{ yes, no, single, words }: MessageBox,
	layout: ReturnType<typeof textMessageBoxLayout>
): readonly (readonly [string, string, UiRect])[] {
	if ( single === "cancel" ) return [ [ no, copy( "UIIT_CTL_CANCEL" ), layout.single ] ];
	if ( single ) return [ [ yes, words?.[0] ?? copy( "UIIT_CTL_CONFIRM" ), layout.single ] ];
	if ( words ) return [ [ yes, words[0], layout.phrases[0] ], [ no, words[1], layout.phrases[1] ] ];
	return [ [ yes, copy( "UIIT_CTL_YES" ), layout.accept ], [ no, copy( "UIIT_CTL_NO" ), layout.refuse ] ];
}

/*
================
simpleMessageBox

The CIFSimpleMessageBox every confirmation or notice on the HUD
opens: the tiled CIFMessageBox client under its frame ring, the
caption, the body from (30,65) and the centred Yes/No pair (52E720),
sized by its lines (textMessageBoxLayout). 52A0F0 gives the body both
alignments 1, so 5248A0 centres each line in the box and in its row.
Its sisters draw through this one owner so they share one look. The
caller owns the blocks and controls around it.
================
*/
export function simpleMessageBox( frame: UiAuthoredFrame, box: MessageBox ) {
	const { quads, text, full, white } = frame;
	const lines = messageBoxLines( box.lines, value => text.run( value ).width );
	const layout = messageBoxPlace( frame, box, lines.map( line => text.run( line ).width ) );
	messageChrome( frame, layout, box.title );
	for ( const [i, line] of lines.entries() ) {
		quads.push( ...text.quads( line, layout.lines[i]!, full, box.colors?.[i] ?? white, BODY_STYLE ) );
	}
	for ( const [id, value, [x, y, width]] of messageBoxButtons( frame, box, layout ) ) {
		button( frame, { id, value, x, y, width, disabled: id === box.yes && !!box.yesDisabled } );
	}
	return layout;
}

// ============================================================================

const IFCOMMON = "Media/interface/ifcommon/";
const FRAME_PARTS = frameParts();
// An unavailable tab (port-only): half-alpha plate, grey label.
const GREY_TAB_PLATE = [ 1, 1, 1, 0x80 / 255 ] as const;
const GREY_TAB_LABEL = [ 0x99 / 255, 0x99 / 255, 0x99 / 255, 1 ] as const;
const SPIN_ARROW = 16;

/*
================
nativeFrame

A main frame at (px, py) sized by its authored node: the frame ring, the
close button and the centred caption.
================
*/
export function nativeFrame(
	frame: UiAuthoredFrame,
	{ node, px, py, caption, closeId }: {
		node: AuthoredControl;
		px: number;
		py: number;
		caption: string;
		closeId: CloseControlId;
	}
) {
	const r: UiRect = [ px, py, node.rect[2], node.rect[3] ];
	frame.blocks.push( r );
	frame.paths.push( ...FRAME_PARTS.map( p => nativeImageFile( node.texture + p ) ) );
	frame.quads.push(
		...frameRing(
			r,
			frameParts().map( p => nativeImageFile( node.texture + p ) ),
			FRAME_PARTS.map( p => frame.resources.size( nativeImageFile( node.texture + p ) ) ),
			frame.full
		)
	);
	closeButton( frame, px + r[2] - 26, py + 10, closeId );
	frameCaption( frame, caption, r );
}

/*
================
nativeTab

A disabled tab refuses input and shows a dim plate and grey label. A busy
tab is only waiting for the server (its owner's request is pending):
it refuses input and always keeps the original look, so a pending
trade never flashes grey.
================
*/
export function nativeTab(
	frame: UiAuthoredFrame,
	{ id, caption, r, selected, style }: {
		id: string;
		caption: string;
		r: UiRect;
		selected: boolean;
		style: { family: string; disabled?: boolean; busy?: boolean; client?: UiRect; };
	}
) {
	const { family, disabled = false, busy = false, client = [ 0, 0, 0, 0 ] } = style;
	const content: UiRect = [
		r[0] + client[0],
		r[1] + client[1],
		r[2] - client[0] - client[2],
		r[3] - client[1] - client[3]
	];
	const path = nativeImageState( IFCOMMON + family + ".ddj", selected ? "_on" : "_off" );
	// Port-only, not native (owner 2026-11-21: the default, no row): a tab
	// the player cannot use is dimmed; the original drew it like any other.
	const grey = disabled;
	image( frame, { r, path, color: grey ? GREY_TAB_PLATE : frame.white } );
	frame.controls.push( { id, label: caption, rect: r, kind: "button", selected, disabled: disabled || busy } );
	frame.quads.push(
		...frame.text.quads( caption, content, frame.full, grey ? GREY_TAB_LABEL : frame.white, {
			hAlign: 1,
			vAlign: 1,
			...tabCaptionFace( frame.text, caption, r[2], selected ? 2 : 0 )
		} )
	);
}

/*
================
nativeSpin

A page spinner: previous and next arrows either side of the page number.
keepsCarry is for a page of item slots: a carried item stays on the cursor.
================
*/
export function nativeSpin(
	frame: UiAuthoredFrame,
	{ node, px, py, previous, next, page, pages, keepsCarry }: {
		node: AuthoredControl;
		px: number;
		py: number;
		previous: string;
		next: string;
		page: number;
		pages: number;
		keepsCarry?: boolean;
	}
) {
	const r = authoredRect( node, px, py );
	for (
		const [id, side, xx, disabled] of [
			[ previous, "left", r[0], page <= 0 ],
			[ next, "right", r[0] + r[2] - SPIN_ARROW, page + 1 >= pages ]
		] as const
	) {
		const n: AuthoredControl = {
			...node,
			type: "CIFButton",
			rect: [ xx, r[1], SPIN_ARROW, SPIN_ARROW ],
			texture: nativeImage( IFCOMMON + "com_" + side + "_arrow.ddj" )
		};
		authoredButton( frame, { node: n, ox: 0, oy: 0, id, label: id, disabled, keepsCarry } );
	}
	frame.quads.push(
		...frame.text.quads(
			String( page + 1 ),
			[ r[0] + SPIN_ARROW, r[1], r[2] - 2 * SPIN_ARROW, r[3] ],
			frame.full,
			frame.white,
			{ hAlign: 1, vAlign: 1 }
		)
	);
}
