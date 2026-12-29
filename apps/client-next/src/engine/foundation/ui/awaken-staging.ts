/*
===========================================================================

awaken-staging.ts - what the Alchemy window's Upgrade page holds (#4574)

Port-only, later-native (v1.696), behind the server's SRO_AWAKEN_STONES. The
page holds one piece of equipment and one Awaken Stone. The server owns the
rules (item/alchemy/awaken.go); this only refuses what can never become a
request, with the later client's own lines.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { AwakenRequest } from "@/engine/contracts/item-process";
import { isAlchemyEquipment, sameRow } from "./alchemy-selection";

const FIRST_BAG_SLOT = 13;
const TYPE_MASK = 0xfffe;
// TID 3/3/11/14, /15, /19 and /20: the ordinary and the special stone, and
// the ordinary ones of the 15th and 16th degree.
const STONE_FLAGS = [ 0x75ec, 0x7dec, 0x9dec, 0xa5ec ] as const;
const CLASSES_PER_DEGREE = 3;
const LOWEST_DEGREE = 11;
const CONDITION = "UIIT_MSG_UPGRADE_CONDITION_TYPE_ERROR";

/*
================
AwakenStaging

The two rows as they were staged, each null while its place is empty.
================
*/
export interface AwakenStaging {
	readonly target: InventoryItem | null;
	readonly stone: InventoryItem | null;
}

export interface AwakenStagingStep {
	readonly staging: AwakenStaging;
	readonly refusal?: string;
}

export const EMPTY_AWAKEN_STAGING = { target: null, stone: null } as const;

/*
================
upgradable

Equipment of the 11th degree or higher. An item whose class is unknown is
left to the server.
================
*/
function upgradable( item: InventoryItem ): boolean {
	const itemClass = item.tooltip?.fields.itemClass;
	return itemClass === undefined || Math.ceil( itemClass / CLASSES_PER_DEGREE ) >= LOWEST_DEGREE;
}

/*
================
isAwakenStone
================
*/
function isAwakenStone( item: InventoryItem ): boolean {
	return STONE_FLAGS.some( flags => flags === (item.typeFlags & TYPE_MASK) );
}

/*
================
stageAwakenItem

A bag item given to the page takes its own place, and leaves it when given
again. A stone needs the equipment first.
================
*/
export function stageAwakenItem( staging: AwakenStaging, item: InventoryItem ): AwakenStagingStep {
	const refused = { staging, refusal: CONDITION };
	if ( item.slot < FIRST_BAG_SLOT ) return refused;
	if ( item.slot === staging.target?.slot ) return { staging: EMPTY_AWAKEN_STAGING };
	if ( item.slot === staging.stone?.slot ) return { staging: { ...staging, stone: null } };
	if ( isAlchemyEquipment( item.typeFlags ) ) {
		return upgradable( item ) ? { staging: { target: item, stone: null } } : refused;
	}
	if ( !staging.target || !isAwakenStone( item ) ) return refused;
	return { staging: { ...staging, stone: item } };
}

/*
================
heldAwakenStaging

The staging after the bag changed: an item that is no longer the same row is
taken off, and its stone with it: another piece of the same gear is not the
one the player chose. A stack of stones may shrink and stay.
================
*/
export function heldAwakenStaging( staging: AwakenStaging, inventory: readonly InventoryItem[] ): AwakenStaging {
	const { target, stone } = staging;
	if ( !target ) return staging;
	const held = inventory.find( item => item.slot === target.slot );
	if ( !held || !sameRow( target, held ) ) return EMPTY_AWAKEN_STAGING;
	const stones = stone && inventory.find( item => item.slot === stone.slot );
	const next = stones?.refObjId === stone?.refObjId ? stones ?? null : null;
	return held === target && next === stone ? staging : { target: held, stone: next };
}

/*
================
stagedAwakenRequest
================
*/
export function stagedAwakenRequest( { target, stone }: AwakenStaging ): AwakenRequest | null {
	if ( !target || !stone ) return null;
	return {
		target: target.slot,
		stone: stone.slot,
		targetRevision: target.socketRevision,
		stoneRevision: stone.socketRevision
	};
}
