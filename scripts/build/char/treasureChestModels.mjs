/*
===========================================================================

treasureChestModels.mjs - the Treasure Rush chests' identities and sources

Port-only, custom (SRO_SERVER_MISSIONS). The names treasureChests.mjs
publishes under and the native files it composes from, kept apart from
the bake so ownedModels.mjs can name the chests without loading it.

===========================================================================
*/

export const PANDORA_CODENAME = "MOB_EVENT_PANDORA";
export const PANDORA_BSR = "res/etc/event_pandora.bsr";
export const QINSHI_BOX_BSR = "res/npc/qinshi/treasurebox.bsr";
export const GOLDEN_BOX_BSR = "res/npc/treasurebox.bsr";

// The references and codenames the server builds (treasure_chest.go:
// TreasureChestRefBase + rarity, MOB_TREASURE_RUSH_<KEY>). The resource
// keys are the port's own: no archive holds them (ownedModels.mjs).
export const TREASURE_CHESTS = Object.freeze( [
	Object.freeze( {
		rarity: "bronze",
		refObjId: 5004001,
		codename: "MOB_TREASURE_RUSH_BRONZE",
		bsr: "res/port/treasure_rush/bronze.bsr"
	} ),
	Object.freeze( {
		rarity: "silver",
		refObjId: 5004002,
		codename: "MOB_TREASURE_RUSH_SILVER",
		bsr: "res/port/treasure_rush/silver.bsr"
	} ),
	Object.freeze( {
		rarity: "golden",
		refObjId: 5004003,
		codename: "MOB_TREASURE_RUSH_GOLDEN",
		bsr: "res/port/treasure_rush/golden.bsr"
	} )
] );

const TREASURE_BSRS = new Set( TREASURE_CHESTS.map( chest => chest.bsr ) );

/*
================
isTreasureChestModel
================
*/
export function isTreasureChestModel( bsr ) {
	return TREASURE_BSRS.has( bsr );
}

/*
================
treasureChestCharacterRows

The chests' characterdata identities as the characterInfo resolver
reads them (service, id, codename, name, original object), each naming
the Pandora box as its original object. The server builds the chest
references at boot, so no textdata row names them; through this one hop
(characterInfo.mjs resolveCharacterInfoRows) they take the Pandora box's
characterInfo row, as they did while they borrowed its model: its height
(the name board above the box's hover), sound profile, hit effects and
effect anchor.
================
*/
export function treasureChestCharacterRows() {
	return TREASURE_CHESTS.map( chest => [
		chest.codename,
		[ "1", String( chest.refObjId ), chest.codename, chest.codename, PANDORA_CODENAME ]
	] );
}
