/*
===========================================================================

mall-pen.ts - draws authored controls at one corner

The desktop mall is made of small authored layouts, each at a corner of its
own: the window, its balances, its bag, its shop, every goods row and each
dialog. A pen holds one such corner, so what draws there names controls and
values only.

===========================================================================
*/
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import type { AuthoredFormPaint, UiAuthoredFrame } from "../frame/frame-contract";

/*
================
MallPen

dy moves a call down from the corner, for a row of a list. busy while the bag
waits for the server: a dialog locks what buys then.
================
*/
export interface MallPen {
	readonly frame: UiAuthoredFrame;
	readonly x: number;
	readonly y: number;
	readonly busy: boolean;
	copy( key: string ): string;
	text( node: AuthoredControl, value: string, dy?: number ): void;
	image( node: AuthoredControl, texture?: string ): void;
	chrome( node: AuthoredControl ): void;
	page( layout: AuthoredLayout, exclude?: readonly number[], dy?: number ): void;
	button( node: AuthoredControl, id: string, caption: string, disabled?: boolean, dy?: number ): void;
	step( node: AuthoredControl, id: string, disabled: boolean ): void;
}

/*
================
createMallPen
================
*/
export function createMallPen(
	frame: UiAuthoredFrame,
	draw: AuthoredFormPaint,
	x: number,
	y: number,
	busy = false
): MallPen {
	return {
		frame,
		x,
		y,
		busy,
		copy: key => frame.copy( key ),
		text: ( node, value, dy = 0 ) => draw.authoredText( frame, { node, ox: x, oy: y + dy, value } ),
		image: ( node, texture = node.texture ) =>
			draw.authoredImage( frame, { node: { ...node, texture }, ox: x, oy: y } ),
		chrome: node => draw.authoredChrome( frame, { node, ox: x, oy: y } ),
		page: ( layout, exclude = [], dy = 0 ) => draw.nativePage( frame, { layout, px: x, py: y + dy, exclude } ),
		button: ( node, id, caption, disabled = false, dy = 0 ) =>
			draw.authoredLabeledButton( frame, { node, ox: x, oy: y + dy, id, caption, disabled } ),
		step: ( node, id, disabled ) => draw.authoredButton( frame, { node, ox: x, oy: y, id, label: "", disabled } )
	};
}
