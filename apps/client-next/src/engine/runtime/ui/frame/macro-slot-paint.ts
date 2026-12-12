/*
===========================================================================

macro-slot-paint.ts - the Auto-Skills slots' item, skill and lattice paint

The later and fallback Macro windows draw their own cells and controls;
this module supplies what those cells show, using the same painters as
the inventory and the hotbar. An internal of frame.ts.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import { quickslotCooldownQuads } from "@/engine/foundation/ui/quickslot-cooldown";
import type { UiAuthoredFrame } from "./frame-contract";
import { image } from "./draw";
import { itemIcon, type ItemSlotContext } from "./item-slot";

// ifinventory.txt GDR_INVENTORY_LATTICE: same interior and border tiles as the bag.
const BAG_LATTICE = "Media/interface/ifcommon/lattice_window/com_lattice_";

/*
================
MacroSlotPaint

itemIcon is the inventory item's icon and overlays; skillIcon is the
skill's icon with the hotbar's cooldown sweep, digits and flash; bagTile
is one bag lattice cell.
================
*/
export interface MacroSlotPaint {
	readonly itemIcon: (
		frame: UiAuthoredFrame,
		spec: { id: string; item: InventoryItem | undefined; r: UiRect; }
	) => void;
	readonly skillIcon: ( frame: UiAuthoredFrame, spec: { skill: SkillMetadata | undefined; r: UiRect; } ) => void;
	readonly bagTile: ( frame: UiAuthoredFrame, spec: { part: string; r: UiRect; } ) => void;
}

/*
================
macroSlotPaint

Bind one frame's slot context and clock, so both skins read the same
receipt-owned cooldowns the hotbar does.
================
*/
export function macroSlotPaint(
	slots: ItemSlotContext,
	iconPath: ( icon: string | undefined ) => string | null,
	now: number
): MacroSlotPaint {
	return {
		itemIcon: ( frame, spec ) => itemIcon( frame, slots, spec ),
		skillIcon: ( frame, spec ) => {
			const path = spec.skill ? iconPath( spec.skill.icon ) : null;
			if ( path ) image( frame, { r: spec.r, path } );
			if ( !spec.skill ) return;
			for (
				const q of quickslotCooldownQuads(
					slots.gameplay?.skillCooldowns ?? [],
					spec.skill.id,
					spec.skill.cooldownGroup ?? 0,
					now,
					spec.r,
					frame.full
				)
			) {
				// The sweep, its digits and its completion flash are images.
				image( frame, { r: q.rect, path: q.texture, color: q.color, uv: q.uv, clip: q.clip } );
			}
		},
		bagTile: ( frame, spec ) => image( frame, { r: spec.r, path: nativeImage( BAG_LATTICE + spec.part + ".ddj" ) } )
	};
}
