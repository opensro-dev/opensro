/*
===========================================================================

ritual-soul.ts - the two Blue Berserk rituals share one ghost model

The quest text describes sight through a talisman or orb. Restoring the
textured surface is a presentation inference, not a native shader claim.

===========================================================================
*/
import type { CharacterPrimitive } from "@/engine/contracts/character";
import type { InventoryItem } from "@/engine/contracts/gameplay";
import { D3DBLEND_BOTHINVSRCALPHA } from "./blend-state";

const SOUL = "/assets/npc/mob/common/questghost_01.glb";
const SIGHT_ITEMS: readonly string[] = [
	"ITEM_QNO_CH_HWAN_1_5_01",
	"ITEM_QNO_EU_HWAN_1_5_01",
	"ITEM_QNO_CH_HWAN_2_5_01",
	"ITEM_QNO_EU_HWAN_2_5_01",
	// The kill exchanges the item before the death animation ends.
	// Both races receive the Chinese fragment for their chain.
	"ITEM_QNO_CH_HWAN_1_5_02",
	"ITEM_QNO_CH_HWAN_2_5_02"
] as const;

/*
================
ritualSoulOpacity

Leave normal fades alone. Only the ritual actor needs a sight check.
================
*/
export function ritualSoulOpacity( model: string, bag: readonly InventoryItem[] | undefined ) {
	if ( model !== SOUL ) return undefined;
	return bag?.some( item => item.quantity > 0 && SIGHT_ITEMS.includes( item.codename ?? "" ) ) ? undefined : 0;
}

/*
================
ritualSoulSurfaces

The black inverse-alpha pass contributes nothing at full opacity. Use
the surface before that override so ordinary spawn and death fades work.
================
*/
export function ritualSoulSurfaces( model: string, primitives: readonly CharacterPrimitive[] ) {
	if ( model !== SOUL ) return primitives;
	return primitives.map( primitive => {
		const { geometry, modifierSource } = primitive;
		if ( !modifierSource || geometry.material?.blendPair?.source !== D3DBLEND_BOTHINVSRCALPHA ) return primitive;
		return {
			...primitive,
			modifierSource: undefined,
			geometry: { ...geometry, material: modifierSource.material }
		};
	} );
}
