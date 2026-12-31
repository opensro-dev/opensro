/*
===========================================================================

auto-potion-input.ts - publish changes to native automatic item input admission

The UI owns dragged controls. The simulation needs their admission state
before executing automatic quickslots, without owning or inspecting the
controls themselves.

===========================================================================
*/

/*
================
createAutoPotionInput
================
*/
export function createAutoPotionInput() {
	let blocked = false;
	return {
		/*
================
sync
================
		*/
		sync( next: boolean ) {
			if ( next === blocked ) return false;
			blocked = next;
			return true;
		},
		/*
================
reset
================
		*/
		reset() {
			blocked = false;
		}
	};
}
