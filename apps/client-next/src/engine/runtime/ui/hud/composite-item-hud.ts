/*
===========================================================================

composite-item-hud.ts - a premium package's window of limited uses

CIFCompositeItemWnd (GDR_COMPOSITE_ITEM, window 0x24) opens when the
player clicks a package's slot on the magic-state board (6E2840, slot
kind 5, through 69F0F0). 6AF780 fills it for that package: one
sys_button per limited item, labelled "%s(%d)" with the item name and its
uses left and disabled at zero, then a cancel button, and it grows the
frame, the background tile and the window to the button count. A button
(6AFB40) runs its row and closes the window; so do cancel, the close
button and Escape (69F450).

This file owns only which package is open; the rows come from the
gameplay state every frame, so a package whose rows end closes it.
composite-item-window.ts lays the window out and draws it.

===========================================================================
*/

/*
================
createCompositeItemHud
================
*/
export function createCompositeItemHud() {
	let open: number | null = null;
	return {
		/*
		================
		open

		The board slot's package; a second click on another package
		refills the same window (6AF780 runs again).
		================
		*/
		open( packageRefObjId: number ) {
			open = packageRefObjId;
		},
		/*
		================
		close
		================
		*/
		close() {
			open = null;
		},
		/*
		================
		packageId
		================
		*/
		packageId(): number | null {
			return open;
		}
	};
}
