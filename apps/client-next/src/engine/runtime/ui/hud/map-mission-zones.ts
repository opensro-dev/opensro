/*
===========================================================================

map-mission-zones.ts - the world map foot's Server Mission zones switch

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). The
"Mission zones" box at the M window's foot, shown only while a running
event marks a zone (foundation/ui/mission-zones.ts). It starts unticked
and stays as the player leaves it for the session; ticking it moves the
map onto the first zone once, as the level filter moves it onto its
grounds. Map tools hand in the centre each frame and route the click.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";

/*
================
createMissionZonesSwitch
================
*/
export function createMissionZonesSwitch() {
	let checked = false;
	// Where ticking moves the map: the first zone, as the last frame
	// offered it; undefined while no zone is marked.
	let centre: Pose | undefined;
	return {
		/*
		================
		checked
		================
		*/
		checked(): boolean {
			return checked;
		},
		/*
		================
		offer

		The frame's first zone centre, undefined while none is marked
		(which hides the box). Returns the box's state to draw, or
		undefined when it is hidden.
		================
		*/
		offer( next: Pose | undefined ): boolean | undefined {
			centre = next;
			return next ? checked : undefined;
		},
		/*
		================
		toggle

		The box's click: the centre to move the map onto when it is now
		ticked, else null (nothing moves).
		================
		*/
		toggle(): Pose | null {
			checked = !checked;
			return checked ? centre ?? null : null;
		},
		/*
		================
		show

		The Server Mission panel's "Show on map": the box ticked.
		================
		*/
		show() {
			checked = true;
		}
	};
}
