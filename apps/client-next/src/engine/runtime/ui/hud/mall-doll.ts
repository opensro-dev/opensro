/*
===========================================================================

mall-doll.ts - the Item Mall mannequin's turn and zoom

Port-only, custom (owner, 2026-12-11: "i can't rotate the view in the
doll on F10, should be able to and zoom it too"). Every Item Mall window
(the renewal one, the classic one and the phone reflow) draws the same
try-on mannequin; this module owns how it is turned and how close it is
seen, and hands ui.ts the doll quad and the region that takes the input.
A drag across the mannequin turns it, the wheel over it zooms in and out
between the authored framing and MAX_ZOOM. The turn and the zoom are
kept while the client runs, as the inventory doll keeps its turn.

===========================================================================
*/
import type { UiControl, UiEvent, UiQuad, UiRect } from "@/engine/contracts/ui";
import { topmostControlAt } from "@/engine/foundation/ui/hit-test";

// The mannequin's region: drags and the wheel over it reach this module.
export const MALL_DOLL_ID = "item-mall-doll";
// The turn one dragged pixel gives, in radians: a full turn across 360.
const TURN_PER_PIXEL = Math.PI / 180;
// One wheel notch's zoom factor, and the zoom's range: 1 is the authored
// framing, the whole figure.
const ZOOM_STEP = 1.15;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
// The doll quad's untinted colour and whole-texture uv.
const WHITE: UiQuad["color"] = [ 1, 1, 1, 1 ];
const WHOLE: UiQuad["uv"] = [ 0, 0, 1, 1 ];

/*
================
createMallDoll
================
*/
export function createMallDoll() {
	let yaw = 0, scale = MIN_ZOOM;

	/*
	================
	turn

	A drag of dx pixels.
	================
	*/
	function turn( dx: number ) {
		yaw += dx * TURN_PER_PIXEL;
	}

	/*
	================
	zoom

	The wheel's delta is deltaY: up (negative) brings the mannequin closer.
	================
	*/
	function zoom( delta: number ) {
		const next = delta < 0 ? scale * ZOOM_STEP : scale / ZOOM_STEP;
		scale = Math.max( MIN_ZOOM, Math.min( MAX_ZOOM, next ) );
	}

	return {
		turn,
		zoom,
		/*
		================
		quad

		The mannequin of gid in rect, at the current turn and zoom.
		================
		*/
		quad( rect: UiRect, gid: number, clip: UiRect ): UiQuad {
			return { doll: { gid, yaw, zoom: scale }, texture: "__doll", rect, uv: WHOLE, color: WHITE, clip };
		},
		/*
		================
		control

		The region over the mannequin that takes its drags and the wheel.
		================
		*/
		control( rect: UiRect ): UiControl {
			return { id: MALL_DOLL_ID, kind: "region", label: "", rect, draggable: true };
		},
		/*
		================
		event

		Turns on a drag of the region and zooms on the wheel over it;
		true when the event was the mannequin's.
		================
		*/
		event( event: UiEvent, controls: readonly UiControl[] ): boolean {
			if ( event.kind === "drag" && event.id === MALL_DOLL_ID ) {
				turn( event.dx );
				return true;
			}
			if ( event.kind !== "scroll" || event.delta === 0 ) return false;
			if ( topmostControlAt( controls, event.x, event.y )?.id !== MALL_DOLL_ID ) return false;
			zoom( event.delta );
			return true;
		}
	};
}
