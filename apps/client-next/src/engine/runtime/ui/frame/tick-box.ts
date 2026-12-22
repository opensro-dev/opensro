/*
===========================================================================

tick-box.ts - a check box or radio button with its caption

The game's own art (com_checkbutton, com_radiobutton) in front of a caption,
the whole line one control, for the windows this port lays out itself. A
window from a resinfo page draws its box at the authored control instead.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { image } from "./draw";
import type { UiFrame } from "./frame-contract";

type Color = UiQuad["color"];

/*
================
TickBox

One line. inset keeps the box and caption off the control's sides, gap is
the space between the two. color is the caption's when it is not the
default of white for a ticked line and grey for the rest; tint fades the box.
================
*/
export interface TickBox {
	readonly id: string;
	readonly caption: string;
	readonly r: UiRect;
	readonly selected: boolean;
	readonly kind?: "check" | "radio";
	readonly inset?: number;
	readonly gap?: number;
	readonly color?: Color;
	readonly tint?: Color;
}

const ART = {
	check: "Media/interface/ifcommon/com_checkbutton.ddj",
	radio: "Media/interface/ifcommon/com_radiobutton.ddj"
} as const;
// The art is 16 pixels square and centres on the line.
const BOX = 16;
const GAP = 4;
const UNTICKED: Color = [ 170 / 255, 170 / 255, 160 / 255, 1 ];

/*
================
tickBox
================
*/
export function tickBox( frame: UiFrame, line: TickBox ) {
	const { id, caption, r, selected, kind = "check", inset = 0, gap = GAP, tint = frame.white } = line;
	const [x, y, width, height] = r, left = x + inset, lead = BOX + gap;
	const { color = selected ? frame.white : UNTICKED } = line;
	const text: UiRect = [ left + lead, y, width - 2 * inset - lead, height ];
	image( frame, {
		r: [ left, y + (height - BOX) / 2, BOX, BOX ],
		path: nativeImageState( ART[kind], selected ? "_on" : "_off" ),
		color: tint
	} );
	frame.quads.push(
		...frame.text.quads( caption, text, text, color, { hAlign: 0, vAlign: 1, overflow: "ellipsis" } )
	);
	frame.controls.push( { id, label: caption, kind: "button", rect: r, selected } );
}
