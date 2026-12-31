/*
===========================================================================

res-layout.ts - the later client's window layouts, decoded

Pure model of one res_ui layout (scripts/vsro/res_ui_layout.py): the
control records a later client's window is authored from, keyed by
their id path below the root ("115/56"). It decodes the format the
asset step publishes (assets/data/res-ui/*.json, issue #4245) and the
texture/frame stems into public image paths; the window instances the
runtime keeps live in runtime/ui/res-layout/res-layout.ts.

Control facts a reader needs first: `rect` is absolute inside the
layout's own canvas, `texture`/`frame` are stems below
interface/... (debug binary extensions stripped at import), `text`
the authored default line, `color` an ARGB u32 (alpha in the top byte)
and `flags`/`rootWord` pass through raw, uninterpreted (the format
owner decodes nothing more; see scripts/vsro/res_ui_layout.py).
===========================================================================
*/
import {
	archiveImageRoot,
	imageUrlStem,
	nativeImage,
	nativeImageFile
} from "@/engine/foundation/assets/native-image-path";

// Published texture roots and the identity quad (importer PR #5137).
// The archive the v1.150 layouts name their art in (native-image-path
// spells its published root).
const RES_LAYOUT_ARCHIVE = "Media";
export const RES_LAYOUT_V1696_IMAGE_ROOT = "/assets/images/v1696/";
export const RES_LAYOUT_DEFAULT_UV = [ 0, 0, 1, 0, 1, 1, 0, 1 ] as const;
// .2dt type 3, a CNIFStretch: a six-piece stretch border (v1.696
// CNIFLayout_CreateControlByType case 3, 0x5327A0). The renderer and the
// op-list windows both choose their border by it.
export const RES_LAYOUT_TYPE_STRETCH = 3;
export const STRETCH_DEFAULT_FRAME = "interface/ifcommon/com_blacksquare_";
// CNIFMinimap 0x7e46ac and CNIFMiniQuestWnd 173.
const MINIMAP_RIGHT_OFFSET = 129, MINI_QUEST_RIGHT_OFFSET = 324;
// CNIF2DAni 0x54d5b0 formats the one-based frame with %02d.
const ANIMATION_FRAME_DIGITS = 2;
// The three pieces CNIFBarWnd 0x538330 loads beside the stem (it names right, mid, then left).
const BAR_PIECES = [ "left", "mid", "right" ] as const;
// Four UV points and the rectangle each have a fixed importer shape (#5137).
const UV_COMPONENTS = 8;
const RECT_COMPONENTS = 4;
// Every stem a layout publishes lives below the archive's interface folder.
const INTERFACE_STEM_PREFIX = "interface/";
// A stem as the archive names it.
const DDJ_SUFFIX = ".ddj";
// CNIFUnderMenuBar 0x7ed981 centres the bar in the viewport.
const CENTRE_DIVISOR = 2;
/*
================
ResLayoutSet

The published legacy and optional v1.696 layout sets.
================
*/
export type ResLayoutSet = "res-ui" | "res-ui-v1696";

/*
================
ResLayoutImages

Where a v1.696 layout's stems resolve: its set's root, except the stems
the set shares with v1.150 (the index's shared list, #5148), which read
the v1.150 file the build already publishes instead of a second copy. A
frame prefix is shared only when every part is, so a frame never mixes
roots. A v1.150 layout has none (null): every stem is a v1.150 path.
================
*/
export interface ResLayoutImages {
	readonly root: string;
	readonly shared: ReadonlySet<string>;
}

/*
================
resLayoutImages

The images of one set. Only the v1.696 set may share stems with v1.150.
================
*/
export function resLayoutImages( root: string, shared: readonly string[] = [] ): ResLayoutImages {
	if ( root !== archiveImageRoot( RES_LAYOUT_ARCHIVE ) && root !== RES_LAYOUT_V1696_IMAGE_ROOT ) {
		throw Error( "Invalid res layout image root" );
	}
	if ( root === archiveImageRoot( RES_LAYOUT_ARCHIVE ) && shared.length ) {
		throw Error( "Shared res layout stems outside v1.696" );
	}
	if ( shared.some( stem => typeof stem !== "string" || !stem.startsWith( INTERFACE_STEM_PREFIX ) ) ) {
		throw Error( "Invalid res layout shared stem" );
	}
	return { root, shared: new Set( shared ) };
}

/*
================
ResLayoutControl

One authored control of a window. `key` is its id path below the
root, `parent` the same path of its container (the root's is null).
`textKey` is the caption's text key (a UIIT_ or UIIS_ symbol) the layout
names, when it names one ('' for a control without a caption key).
================
*/
export interface ResLayoutControl {
	readonly key: string;
	readonly id: number;
	readonly parent: string | null;
	readonly children: readonly string[];
	readonly type: number;
	readonly className: string;
	readonly rect: readonly [number, number, number, number];
	readonly uv: readonly [number, number, number, number, number, number, number, number];
	readonly frame: string;
	readonly texture: string;
	readonly text: string;
	readonly textKey: string;
	readonly color: number;
	readonly flags: number;
	readonly rootWord: number;
}

/*
================
ResLayout

One decoded window layout: its root control id and every control by
key, in the published file order (root first, every subtree
parent-before-child). Later code reads the graph only through here.
================
*/
export interface ResLayout {
	readonly format: "res-ui-layout";
	readonly version: 1 | 2;
	readonly reparented: readonly string[];
	readonly images: ResLayoutImages | null;
	readonly name: string;
	readonly root: ResLayoutControl;
	readonly controls: Readonly<Record<string, ResLayoutControl>>;
	readonly order: readonly string[];
}

/*
================
decodeResLayout

Importer PR #5137 treats control keys as opaque strings: re-attached records
use "<id>" or "<id>@<recordIndex>" (for example "16@57") and appear in
reparented. V2 always includes uv, using [0,0,1,0,1,1,0,1] when absent in
the record. Type-23 tree views may name comma-separated frame stems; this
runtime does not draw those frames, which belong to their windows.
================
*/
export function decodeResLayout( value: unknown, images: ResLayoutImages | null = null ): ResLayout {
	const record = ( v: unknown ): v is Record<string, unknown> =>
		typeof v === "object" && v !== null && !Array.isArray( v );
	const number = ( v: unknown ) => {
		if ( typeof v !== "number" || !Number.isFinite( v ) ) throw Error( "Invalid res layout number" );
		return v;
	};
	const string = ( v: unknown ) => {
		if ( typeof v !== "string" ) throw Error( "Invalid res layout string" );
		return v;
	};
	if ( !record( value ) || value.format !== "res-ui-layout" || (value.version !== 1 && value.version !== 2) ) {
		throw Error( "Not a res_ui layout" );
	}
	// The root names a control by its key, as parent and children do
	// (scripts/vsro/res_ui_layout.py writes str(root)).
	const name = string( value.name ), rootKey = string( value.root );
	if ( !Array.isArray( value.controls ) || !value.controls.length ) {
		throw Error( "Invalid res layout control list" );
	}
	const controls: Record<string, ResLayoutControl> = {};
	const order: string[] = [];
	for ( const raw of value.controls ) {
		if ( !record( raw ) ) throw Error( "Invalid res layout control" );
		const rectValue = raw.rect;
		if ( !Array.isArray( rectValue ) || rectValue.length !== RECT_COMPONENTS ) {
			throw Error( "Invalid res layout rect" );
		}
		const uv = decodeUv( raw.uv );
		const key = string( raw.key );
		const control: ResLayoutControl = {
			key,
			id: number( raw.id ),
			parent: raw.parent === null ? null : string( raw.parent ),
			children: (raw.children as unknown[]).map( string ),
			type: number( raw.type ),
			className: string( raw.className ),
			rect: [ number( rectValue[0] ), number( rectValue[1] ), number( rectValue[2] ), number( rectValue[3] ) ],
			uv,
			frame: string( raw.frame ),
			texture: string( raw.texture ),
			text: string( raw.text ),
			// The caption's text key (res_ui_layout.py's TEXT_KEY field): a
			// layout older than the key's export simply has none.
			textKey: typeof raw.textKey === "string" ? raw.textKey : "",
			color: number( raw.color ),
			flags: number( raw.flags ),
			rootWord: number( raw.rootWord )
		};
		if ( controls[key] ) throw Error( "Duplicate res layout control " + key );
		controls[key] = control;
		order.push( key );
	}
	const root = controls[rootKey];
	if ( !root || root.parent !== null ) throw Error( "Invalid res layout root" );
	for ( const control of Object.values( controls ) ) {
		for ( const child of control.children ) {
			if ( controls[child]?.parent !== control.key ) {
				throw Error( "Invalid res layout child link in " + control.key );
			}
		}
		if ( control.parent !== null && !controls[control.parent!]?.children.includes( control.key ) ) {
			throw Error( "Invalid res layout parent link in " + control.key );
		}
	}
	const reparented = decodeReparented( value.reparented, controls, root );
	return { format: "res-ui-layout", version: value.version, name, root, controls, order, reparented, images };
}

/*
================
decodeUv

Older layouts omit UV; present values must contain four finite points.
================
*/
function decodeUv( value: unknown ): ResLayoutControl["uv"] {
	if ( value === undefined ) return RES_LAYOUT_DEFAULT_UV;
	if (
		!Array.isArray( value ) || value.length !== UV_COMPONENTS ||
		value.some( v => typeof v !== "number" || !Number.isFinite( v ) )
	) throw Error( "Invalid res layout uv" );
	return value as unknown as ResLayoutControl["uv"];
}
/*
================
decodeReparented

Importer-attached records must exist directly below the root.
================
*/
function decodeReparented(
	value: unknown,
	controls: Readonly<Record<string, ResLayoutControl>>,
	root: ResLayoutControl
): readonly string[] {
	if ( value === undefined ) return [];
	if (
		!Array.isArray( value ) || value.some( key => typeof key !== "string" || controls[key]?.parent !== root.key )
	) throw Error( "Invalid res layout reparented" );
	return value;
}

/*
================
resLayoutImagePath

The public image path for a texture/frame stem, or "" for none: the
set's root, or v1.150's for a stem the set shares with it. Stems the
import publishes never leave interface/... .
================
*/
export function resLayoutImagePath( stem: string, images: ResLayoutImages | null = null ): string {
	if ( !stem ) return "";
	const cleaned = imageUrlStem( stem.toLowerCase() ).replaceAll( "\\", "/" );
	if ( !cleaned.startsWith( INTERFACE_STEM_PREFIX ) ) throw Error( "Foreign res layout texture " + stem );
	const root = images && !images.shared.has( cleaned ) ? images.root : archiveImageRoot( RES_LAYOUT_ARCHIVE );
	// The v1.150 set is archive art: the native-image owner spells it.
	return root === archiveImageRoot( RES_LAYOUT_ARCHIVE ) ?
		nativeImage( "Media/" + cleaned + ".ddj" ) :
		nativeImageFile( root + cleaned );
}

/*
================
resLayoutFrameParts

The nine image parts of a window frame stem: the left/up tile set
the frame ring draws (foundation frame-ring's own order).
================
*/
export function resLayoutFrameParts( frame: string, images: ResLayoutImages | null = null ): readonly string[] {
	if ( !frame ) return [];
	return [ "left_up", "right_up", "right_down", "left_down", "left_side", "mid_up", "right_side", "mid_down" ]
		.map( part => resLayoutImagePath( frame + part, images ) );
}

/*
================
resLayoutFramePrefix

The public path prefix frame-ring appends "<part>.png" to, or "" for
no frame. A frame stem ends in "_" (interface/frame/mframe_wnd_), so
the prefix is the stem's public path without an extension; passing
resLayoutImagePath's ".png" path there names parts that do not exist.
================
*/
export function resLayoutFramePrefix( frame: string, images: ResLayoutImages | null = null ): string {
	if ( !frame ) return "";
	return imageUrlStem( resLayoutImagePath( frame, images ) );
}

/*
================
resLayoutUvRect

The default quad leaves the existing image path unchanged.
================
*/
export function resLayoutUvRect( uv: ResLayoutControl["uv"] ): readonly [number, number, number, number] | null {
	if ( uv.every( ( value, i ) => value === RES_LAYOUT_DEFAULT_UV[i] ) ) return null;
	return [ uv[0], uv[1], uv[4], uv[5] ];
}
/*
================
resLayoutGaugeQuad

Inferred left-to-right clipping of the control-sized gauge art.
================
*/
export function resLayoutGaugeQuad(
	rect: readonly [number, number, number, number],
	ratio: number,
	uvRect: readonly [number, number, number, number] | null
) {
	const width = Math.trunc( rect[2] * (Number.isFinite( ratio ) ? Math.max( 0, Math.min( 1, ratio ) ) : 0) );
	if ( !(width > 0) ) return null;
	const uv = uvRect ?? [ 0, 0, 1, 1 ];
	return {
		rect: [ rect[0], rect[1], width, rect[3] ] as const,
		uv: [ uv[0], uv[1], uv[0] + (uv[2] - uv[0]) * width / rect[2], uv[3] ] as const
	};
}
/*
================
resLayoutBarParts

CNIFBarWnd texture setter 0x538330 replaces the final piece name.
================
*/
export function resLayoutBarParts(
	stem: string,
	images: ResLayoutImages | null = null
): readonly [string, string, string] | null {
	const base = stem.replace( /\.(ddj|png)$/i, "" ).replace( /(left|mid|right)$/i, "" );
	if ( base === stem.replace( /\.(ddj|png)$/i, "" ) ) return null;
	return [
		resLayoutImagePath( base + BAR_PIECES[0] + DDJ_SUFFIX, images ),
		resLayoutImagePath( base + BAR_PIECES[1] + DDJ_SUFFIX, images ),
		resLayoutImagePath( base + BAR_PIECES[2] + DDJ_SUFFIX, images )
	];
}
/*
================
resLayoutBarRects

The middle stretch rather than tiling is inferred.
================
*/
export function resLayoutBarRects(
	rect: readonly [number, number, number, number],
	leftWidth: number,
	rightWidth: number
) {
	const [x, y, w, h] = rect;
	return [ [ x, y, leftWidth, h ], [ x + leftWidth, y, Math.max( 0, w - leftWidth - rightWidth ), h ], [
		x + w - rightWidth,
		y,
		rightWidth,
		h
	] ] as const;
}
/*
================
resLayoutAnimationFramePath

CNIF2DAni 0x54d5b0 uses %s%02d.ddj, with one-based frames.
================
*/
export function resLayoutAnimationFramePath(
	stem: string,
	frame: number,
	images: ResLayoutImages | null = null
): string {
	if ( !stem || !Number.isFinite( frame ) || frame < 1 ) return "";
	return resLayoutImagePath(
		stem.replace( /\.(ddj|png)$/i, "" ) + String( Math.trunc( frame ) ).padStart( ANIMATION_FRAME_DIGITS, "0" ) +
			DDJ_SUFFIX,
		images
	);
}
/*
================
resLayoutFaceStem
================
*/
export function resLayoutFaceStem( stem: string, on: boolean ): string {
	return stem.replace( /_(off|on)(?=\.(?:ddj|png)$|$)/i, on ? "_on" : "_off" );
}
/*
================
ResLayoutAnchor
================
*/
export type ResLayoutAnchor = "bottomCentre" | "topRight129" | "rightEdge324" | "free";
/*
================
anchorResLayout

Under-menu bar 0x7ed981 / 0x80aab7. Free returns the authored origin for
windowPlacement.frame's default; below DESKTOP_WIDTH callers use fitUiGroup.
================
*/
export function anchorResLayout(
	layout: ResLayout,
	rule: ResLayoutAnchor,
	viewport: { readonly width: number; readonly height: number; }
): readonly [number, number] {
	const [x, y, w, h] = layout.root.rect;
	if ( rule === "bottomCentre" ) return [ Math.trunc( (viewport.width - w) / CENTRE_DIVISOR ), viewport.height - h ];
	if ( rule === "topRight129" ) return [ viewport.width - MINIMAP_RIGHT_OFFSET, 0 ];
	if ( rule === "rightEdge324" ) return [ viewport.width - MINI_QUEST_RIGHT_OFFSET, y ];
	return [ x, y ];
}
