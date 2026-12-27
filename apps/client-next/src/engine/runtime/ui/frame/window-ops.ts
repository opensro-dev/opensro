/*
===========================================================================

window-ops.ts - draws a window's list of shapes onto the frame

The shapes are foundation/ui/window-ops.ts's.

===========================================================================
*/
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { frameRing, nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import { normalTile } from "@/engine/foundation/ui/normal-tile";
import { stretchRing, stretchRingParts } from "@/engine/foundation/ui/stretch-ring";
import {
	type WindowButtonOp,
	windowButtonFace,
	type WindowOp,
	windowOpPictures,
	type WindowScrollbarOp,
	type WindowTextOp
} from "@/engine/foundation/ui/window-ops";
import { rect } from "./draw";
import type { UiFrame } from "./frame-contract";

const STRETCH_PARTS = stretchRingParts();

/*
================
paintRing
================
*/
function paintRing( frame: UiFrame, op: Extract<WindowOp, { kind: "frame"; }> ) {
	const pieces = nativeFrameParts( op.prefix );
	frame.paths.push( ...pieces );
	frame.quads.push( ...frameRing( op.rect, pieces, pieces.map( path => frame.resources.size( path ) ), frame.full ) );
}

/*
================
paintStretch

A CNIFStretch's six pieces (0x5648D0): corners and sides.
================
*/
function paintStretch( frame: UiFrame, op: Extract<WindowOp, { kind: "stretch"; }> ) {
	const pieces = STRETCH_PARTS.map( part => nativeImage( op.prefix + part + ".ddj" ) );
	const ring = stretchRing( op.rect, pieces, frame.resources.size, frame.full );
	frame.paths.push( ...ring.paths );
	frame.quads.push( ...ring.quads );
}

/*
================
paintText
================
*/
function paintText( frame: UiFrame, op: WindowTextOp ) {
	const { value, rect: r, clip = frame.full, color, hAlign, vAlign, fontIndex, overflow } = op;
	frame.quads.push( ...frame.text.quads( value, r, clip, color, {
		hAlign,
		vAlign,
		...fontIndex === undefined ? {} : { fontIndex },
		...overflow === undefined ? {} : { overflow }
	} ) );
}

/*
================
paintButton

A face that is not here yet leaves the authored art in place.
================
*/
function paintButton( frame: UiFrame, op: WindowButtonOp ) {
	const { id, label, selected, disabled = false } = op;
	const face = windowButtonFace( op, frame.hover, frame.pressed );
	const art = frame.resources.has( face ) ? face : op.texture;
	if ( art && frame.resources.has( art ) ) {
		rect( frame, { r: op.rect, color: op.color ?? frame.white, textureId: art } );
	}
	frame.controls.push( { id, label, rect: op.rect, kind: "button", selected, disabled } );
}

/*
================
paintWindowOp

One shape. The caller admits its pictures.
================
*/
export function paintWindowOp( frame: UiFrame, op: WindowOp ) {
	switch ( op.kind ) {
		case "tile":
			frame.quads.push( ...normalTile( op.rect, op.path, frame.resources.size( op.path ), frame.full ) );
			break;
		case "image":
			if ( frame.resources.has( op.path ) ) rect( frame, { r: op.rect, color: frame.white, textureId: op.path } );
			break;
		case "frame":
			paintRing( frame, op );
			break;
		case "stretch":
			paintStretch( frame, op );
			break;
		case "rect":
			rect( frame, { r: op.rect, color: op.color } );
			break;
		case "hover":
			frame.controls.push( { id: op.id, label: op.label, rect: op.rect, kind: "region" } );
			break;
		case "text":
			paintText( frame, op );
			break;
		case "button":
			paintButton( frame, op );
			break;
	}
}

/*
================
paintScrollbarOp

The bar with its three controls. Returns the thumb's travel in pixels.
================
*/
export function paintScrollbarOp( frame: UiFrame, op: WindowScrollbarOp ): number {
	const { resources, full, hover, pressed } = frame;
	const bar = chatScrollbar( op.id, op.rect, op.total, op.page, op.value, resources.size, full, hover, pressed );
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
	return bar.travel;
}

/*
================
paintWindowOps

A whole window: its pictures' admission, then every shape in order.
================
*/
export function paintWindowOps( frame: UiFrame, ops: readonly WindowOp[] ) {
	frame.paths.push( ...windowOpPictures( ops ) );
	for ( const op of ops ) paintWindowOp( frame, op );
}
