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
import type { TickBox, UiFrame } from "./frame-contract";

type Color = UiQuad["color"];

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
	const {
		id,
		caption,
		r,
		selected,
		kind = "check",
		inset = 0,
		gap = GAP,
		tint = frame.white,
		whole = false,
		helpText,
		label = caption
	} = line;
	const [x, y, width, height] = r, left = x + inset, lead = BOX + gap;
	const { color = selected ? frame.white : UNTICKED } = line;
	const text: UiRect = [ left + lead, y, width - 2 * inset - lead, height ];
	image( frame, {
		r: [ left, y + (height - BOX) / 2, BOX, BOX ],
		path: nativeImageState( ART[kind], selected ? "_on" : "_off" ),
		color: tint
	} );
	const style = { hAlign: 0, vAlign: 1, ...whole ? {} : { overflow: "ellipsis" as const } };
	frame.quads.push( ...frame.text.quads( caption, text, whole ? frame.full : text, color, style ) );
	frame.controls.push( { id, label, kind: "button", rect: r, selected, helpText } );
}
