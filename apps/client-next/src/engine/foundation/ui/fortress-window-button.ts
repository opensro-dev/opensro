/*
===========================================================================

fortress-window-button.ts - the push button of the port's fortress windows

Port-only, not native. The Cave of Discipline's window
(hud/fortress-dungeon-view.ts) and the fortress introduction's
(hud/fortress-intro-view.ts) wear the arena family's com_mid_button02. A
"button" shape draws only its face and takes the click, so the caption is
a text shape of its own over it: both windows once left it out and an
armed button stood blank.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import type { WindowOp } from "@/engine/foundation/ui/window-ops";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

const BUTTON_IMAGE = "Media/interface/ifcommon/com_mid_button02.ddj";
const ARMED = [ 1, 1, 1, 1 ] as const;
const DIM = [ .72, .72, .72, 1 ] as const;

/*
================
FortressWindowButton
================
*/
export interface FortressWindowButton {
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly armed: boolean;
}

/*
================
fortressWindowButton

An armed button is a control; one that cannot fire is its face and
caption drawn dim, so the window never offers a dead click.
================
*/
export function fortressWindowButton( button: FortressWindowButton ): WindowOp[] {
	const { id, label, rect, armed } = button;
	const texture = nativeImage( BUTTON_IMAGE );
	const face: WindowOp = armed ?
		{ kind: "button", id, label, rect, texture, color: ARMED, selected: false } :
		{ kind: "image", path: texture, rect };
	return [ face, { kind: "text", value: label, rect, color: armed ? ARMED : DIM, hAlign: 1, vAlign: 1 } ];
}
