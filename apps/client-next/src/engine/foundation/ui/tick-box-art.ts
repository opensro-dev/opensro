/*
===========================================================================

tick-box-art.ts - the check box and radio button faces

One owner for the game's two tick-box arts (com_checkbutton,
com_radiobutton) and their _on/_off faces, so the shared frame helper
(frame/tick-box.ts) and the op-list windows that draw their own box
(unique-status-view, map-chrome, caravan-hire-window) name the same
files.

===========================================================================
*/
import { nativeImageState } from "@/engine/foundation/assets/native-image-path";

export type TickBoxKind = "check" | "radio";

// The art is 16 pixels square.
export const TICK_BOX_SIZE = 16;

const ART = {
	check: "Media/interface/ifcommon/com_checkbutton.ddj",
	radio: "Media/interface/ifcommon/com_radiobutton.ddj"
} as const;

/*
================
tickBoxArt

The box's texture path for the state it shows: ticked or not.
================
*/
export function tickBoxArt( kind: TickBoxKind, on: boolean ): string {
	return nativeImageState( ART[kind], on ? "_on" : "_off" );
}
