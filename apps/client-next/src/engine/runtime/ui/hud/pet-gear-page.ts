/*
===========================================================================

pet-gear-page.ts - draws the attack pet's gear page

Port-only (the pet expansion): the character inventory's equipment side for
an attack pet, its model between three sockets with the level, the worn
count and the cooldown reduction below. Every value is the server's
training state; ui.ts takes the clicks and drags.

===========================================================================
*/
import type { InventoryItem, PetTraining } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { PET_GEAR_SLOTS } from "@/engine/foundation/ui/pet-training";
import { DOLL2_TEXTURE } from "@/engine/foundation/ui/ui";
import type { AuthoredArtPaint, UiAuthoredFrame } from "../frame/frame-contract";
import type { HudItemSlotContext, ItemMarkPaint } from "./hud-view";

const DOLL: UiRect = [ 74, 18, 182, 200 ];
// Each slot's place on the page, in PET_GEAR_SLOTS order.
const PLACES = [ [ 32, 46 ], [ 32, 120 ], [ 266, 46 ] ] as const;
const SLOT_SIZE = 32;
const SOCKET_MARGIN = 4;
const SOCKET_SIZE = 40;
// A slot's name, from the slot's corner.
const NAME: UiRect = [ -12, 38, 56, 12 ];
const LINE: UiRect = [ 20, 232, 290, 16 ];
const LINE_PITCH = 20;
const CENTRED = { hAlign: 1 } as const;
const GOLD: UiQuad["color"] = [ .94, .85, .63, 1 ];
const BLUE: UiQuad["color"] = [ .45, .75, 1, 1 ];

type PetGearPaint = Pick<AuthoredArtPaint, "image"> & ItemMarkPaint;

/*
================
PetGearView

One frame of the page at the window's page origin ox, oy.
================
*/
interface PetGearView {
	readonly ox: number;
	readonly oy: number;
	readonly training: PetTraining;
	readonly level: number;
	readonly sockets: Readonly<Record<number, string>>;
	readonly itemSlots: HudItemSlotContext;
	readonly busy: boolean;
}

/*
================
drawWornItem
================
*/
function drawWornItem(
	frame: UiAuthoredFrame,
	draw: PetGearPaint,
	slots: HudItemSlotContext,
	{ id, item, r }: { id: string; item: InventoryItem; r: UiRect; }
) {
	const icon = slots.iconPath( item.icon );
	if ( !icon ) return;
	draw.image( frame, { r, path: icon } );
	draw.equipmentOverlay( frame, slots, { item, r } );
	draw.itemEffects( frame, slots, { id, owned: item, r } );
}

/*
================
drawPetGearPage
================
*/
export function drawPetGearPage( frame: UiAuthoredFrame, draw: PetGearPaint, view: PetGearView ) {
	const { ox, oy, training, busy } = view, { full, white } = frame;
	// The wolf is framed from its own bounds.
	frame.quads.push( {
		doll: { gid: training.gid, yaw: 0, fit: true },
		texture: DOLL2_TEXTURE,
		rect: [ ox + DOLL[0], oy + DOLL[1], DOLL[2], DOLL[3] ],
		uv: [ 0, 0, 1, 1 ],
		color: white,
		clip: full
	} );
	for ( const [i, gear] of PET_GEAR_SLOTS.entries() ) {
		const [left, top] = PLACES[i]!, x = ox + left, y = oy + top, r: UiRect = [ x, y, SLOT_SIZE, SLOT_SIZE ];
		const item = training.gear[i] ?? undefined, id = "pet-gear:" + i;
		draw.image( frame, {
			r: [ x - SOCKET_MARGIN, y - SOCKET_MARGIN, SOCKET_SIZE, SOCKET_SIZE ],
			path: view.sockets[gear.socket]!
		} );
		if ( item ) drawWornItem( frame, draw, view.itemSlots, { id, item, r } );
		frame.quads.push(
			...frame.text.quads( gear.name, [ x + NAME[0], y + NAME[1], NAME[2], NAME[3] ], full, white, CENTRED )
		);
		frame.controls.push( {
			id,
			label: item?.name ?? gear.name,
			...(item ? {} : { helpText: gear.name + ": drag pet gear here from the bag." }),
			rect: r,
			kind: "button",
			disabled: busy,
			rightActivate: !!item,
			draggable: !!item && !busy,
			inspect: !!item && view.itemSlots.touchInspect()
		} );
	}
	const worn = training.gear.filter( item => item !== null ).length;
	const lines = [
		{ value: `Pet level ${view.level}    Equipment ${worn}/${PET_GEAR_SLOTS.length}`, color: GOLD },
		{ value: `Skill cooldown reduction: ${training.stats?.cooldownPercent ?? 0}%`, color: BLUE }
	];
	for ( const [i, { value, color }] of lines.entries() ) {
		const r: UiRect = [ ox + LINE[0], oy + LINE[1] + i * LINE_PITCH, LINE[2], LINE[3] ];
		frame.quads.push( ...frame.text.quads( value, r, full, color, CENTRED ) );
	}
}
