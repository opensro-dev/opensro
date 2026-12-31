/*
===========================================================================

ownedModels.mjs - entity models the port draws itself, with no retail BSR

Port-only, not native: these published manifest rows name a resource no
retail archive holds. The Stormbrood egg (crowEgg.mjs, an npc COS), the
Treasure Rush chests (treasureChests.mjs, composed from native parts) and the
pet gear's ground model (portItemRows.mjs PORT_PET_DROP_MODEL, an itemdrop)
are GLBs the build writes, and their rows carry whatever particle modifiers
they have (the collar borrows the armor chest's glow; the egg has none).
The derived quest markers (questMarkerArt.mjs, skillfx) reuse a v1.696
marker's GLB and carry their recoloured program in their rows.
Every reader that would otherwise open the retail BSR behind a manifest row
(the effect closure, the entity modifier publisher, the BSR parity audit)
asks here first, so the list of owned models lives in one place.

===========================================================================
*/
import { CROW_EGG_BSR } from "./crowEgg.mjs";
import { isTreasureChestModel } from "./treasureChestModels.mjs";
import { PORT_PET_DROP_MODEL } from "../shared/portItemRows.mjs";
import { isDerivedQuestMarkerModel } from "../effects/questMarkerArt.mjs";

/*
================
isOwnedModel

Whether a manifest row of domain names an owned GLB instead of a retail
BSR. bsr is the row's resource path (res/...).
================
*/
export function isOwnedModel( domain, bsr ) {
	return domain === "npc" && (bsr === CROW_EGG_BSR || isTreasureChestModel( bsr )) ||
		domain === "itemdrop" && bsr === `res/${PORT_PET_DROP_MODEL}` ||
		domain === "skillfx" && isDerivedQuestMarkerModel( bsr );
}
