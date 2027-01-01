/*
===========================================================================

bench-slots.ts - what a bag item put into an open bench window asks for

The alchemy window and the craft window (#4575) both take bag items by a drop
on any of their controls, a double click and a Ctrl+click in the bag. The
alchemy window takes a drop on its bare parts too: the original's window
hears the drop itself and finds the place from the item alone
(CIFAlchemyReinforce_BindItemSlot, client 62B6D0). This names the control each of those presses, for the window that is open.

===========================================================================
*/
import { CRAFT_GIVE, CRAFT_ID, CRAFT_PANEL } from "./craft-list";

const ALCHEMY_PANEL = "Alchemy";
const ALCHEMY_ID = "alchemy-";
const ALCHEMY_SLOT = "alchemy-slot:";
// Under all the window's controls. Not "alchemy-": it is no item slot (#6206).
export const ALCHEMY_BODY = "window-body:Alchemy";
const BAG_SLOT = "slot:";

/*
================
benchOf

The prefixes of the controls a bench takes a drop on, and of the one that
takes an item.
================
*/
function benchOf( panel: string ) {
	if ( panel === ALCHEMY_PANEL ) return { controls: [ ALCHEMY_ID, ALCHEMY_BODY ], slot: ALCHEMY_SLOT };
	return panel === CRAFT_PANEL ? { controls: [ CRAFT_ID ], slot: CRAFT_GIVE } : null;
}

/*
================
benchDrop

A bag slot dropped on a control; null when that is not the open bench's.
================
*/
export function benchDrop( panel: string, target: string, slot: number ): string | null {
	const bench = benchOf( panel );
	return bench?.controls.some( prefix => target.startsWith( prefix ) ) ? bench.slot + slot : null;
}

/*
================
benchPick

A click on a bag slot's control beside the open bench; null for any other.
================
*/
export function benchPick( panel: string, control: string ): string | null {
	const bench = benchOf( panel );
	return bench && control.startsWith( BAG_SLOT ) ? bench.slot + control.slice( BAG_SLOT.length ) : null;
}
