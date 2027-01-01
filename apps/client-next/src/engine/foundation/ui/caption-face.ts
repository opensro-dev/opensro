/*
===========================================================================

caption-face.ts - which face a caption on a plate is drawn in

Port-only, not native (the original draws every caption in its own face and
lets it run past the plate). A tab, a button, a combo box and a column head
all choose their face here, so that no window decides it for itself.

===========================================================================
*/
import { CAPTION_MARGIN, narrowFace } from "./text-lines";

// A bold caption's run is this much wider than its ink (the last
// glyph's advance past its ink and the first glyph's origin): "Basic Info"
// runs 65 with 63 of ink.
const TAB_RUN_OVERHANG = 2;
// A tab's art bends in at its upper corners, so a caption keeps this far
// inside each side of the plate.
const TAB_FIT_MARGIN = 6;

/*
================
TextRuns

What measures a text: the width its run takes in a weight and a face.
================
*/
export interface TextRuns {
	run( value: string, fontStyle?: number, fontIndex?: number ): { readonly width: number; };
}

/*
================
tabCaptionFace

The face and weight a tab draws its caption in. A selected tab's caption
is bold (fontStyle 2).
Port-only: a caption that would reach the plate's rim (Magic Pang's
"Equipment", 69 bold on a 60-pixel tab; the stall's "Items to sell", 77
on 80) drops to the regular weight, then to the narrow face; the atlas
has no bold narrow face. The measure is the plate, not the content
insets: the guild's "Guild info" (62 bold, content 60) is centred past
its insets but well inside its 72-pixel plate, and stays bold.
================
*/
export function tabCaptionFace( text: TextRuns, caption: string, room: number, fontStyle: number ) {
	const fitted = room - 2 * TAB_FIT_MARGIN;
	if ( text.run( caption, fontStyle, 0 ).width - TAB_RUN_OVERHANG <= fitted ) {
		return { fontIndex: 0, fontStyle };
	}
	const measure = ( line: string, face: number ) => text.run( line, 0, face ).width;
	return { fontIndex: narrowFace( caption, fitted, 0, measure ), fontStyle: 0 };
}

/*
================
plateFace

Port-only: the face of a one-line text on a plate this wide: the narrow one
when the text would reach the plate's bevel in face 0.
================
*/
export function plateFace( text: TextRuns, value: string, width: number ): number {
	const measure = ( line: string, face: number ) => text.run( line, 0, face ).width;
	return narrowFace( value, width - 2 * CAPTION_MARGIN, 0, measure );
}
