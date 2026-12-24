/*
===========================================================================

socket-skill-hud.ts - the column of skills beside a worn, socketed item

Port-only, not native to v1.150, behind the server's SRO_SOCKET_ALCHEMY
(#3911). The later client (v1.696) opens it on a right-click on worn
equipment: one slot for each made socket, from the item's right edge down, or
from its left edge or higher where the screen ends (C8CF80, C18690). A stone's
skill is used from it with a right-click, or dragged to the hotbar; an empty
socket shows an empty slot. A second right-click closes it.

Only which item is open lives here. The item, its stones and its place come
with each frame, so the column goes when the item does.

INFERENCE: the later client's slots touch, and their plate was not found, so
the plate and its spacing are the Spirit strip's.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { EQUIPMENT_SLOT_COUNT } from "@/engine/foundation/gameplay/item-activation";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawLentSkill, drawLentSkillPlate, LENT_SKILL_PLATE_SIZE, type LentSkillView } from "./lent-skill-slot";

const PLATE_INSET = 2;
const BACK_ID = "socket-skills:";

/*
================
opensColumn

A worn item with a stone in it. One with only empty sockets has nothing to
show, so a right-click takes it off as it does any other.
================
*/
function opensColumn( item: InventoryItem ): boolean {
	return item.slot < EQUIPMENT_SLOT_COUNT && !!item.sockets?.some( socket => socket.stone !== 0 );
}

/*
================
columnRect

Beside the item, kept on the screen.
================
*/
function columnRect( frame: UiAuthoredFrame, item: UiRect, slots: number ): UiRect {
	const width = LENT_SKILL_PLATE_SIZE, height = slots * LENT_SKILL_PLATE_SIZE, right = item[0] + item[2];
	return [
		right + width > frame.w ? item[0] - width : right,
		Math.min( item[1], frame.h - height ),
		width,
		height
	];
}

/*
================
createSocketSkillHud
================
*/
export function createSocketSkillHud() {
	let open: { readonly slot: number; readonly refObjId: number; } | null = null;
	return {
		/*
		================
		press

		A right-click on an item. Returns whether it was one to open or close.
		================
		*/
		press( item: InventoryItem ): boolean {
			if ( !opensColumn( item ) ) return false;
			open = open?.slot === item.slot ? null : { slot: item.slot, refObjId: item.refObjId };
			return true;
		},
		close() {
			open = null;
		},
		/*
		================
		draw

		Called after the equipment slots, whose control says where the item is;
		without one (the avatar page) the column is not shown.
		================
		*/
		draw( frame: UiAuthoredFrame, inventory: readonly InventoryItem[], view: LentSkillView ) {
			if ( !open ) return;
			const { slot, refObjId } = open;
			const item = inventory.find( row => row.slot === slot );
			if ( !item || item.refObjId !== refObjId || !opensColumn( item ) ) {
				open = null;
				return;
			}
			const at = frame.controls.find( control => control.id === "slot:" + slot )?.rect;
			const sockets = item.sockets ?? [];
			if ( !at ) return;
			const rect = columnRect( frame, at, sockets.length );
			frame.blocks.push( rect );
			// Under the slots: a press between two of them must not reach the item behind.
			frame.controls.push( {
				id: BACK_ID + slot,
				label: item.name ?? "Item skills",
				rect,
				kind: "button",
				disabled: true
			} );
			sockets.forEach( ( socket, index ) => {
				const x = rect[0] + PLATE_INSET, y = rect[1] + PLATE_INSET + index * LENT_SKILL_PLATE_SIZE;
				drawLentSkillPlate( frame, x, y );
				if ( socket.skill !== undefined ) drawLentSkill( frame, view, socket.skill, x, y );
			} );
		}
	};
}
