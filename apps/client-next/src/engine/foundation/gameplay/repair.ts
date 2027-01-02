/*
===========================================================================

repair.ts - equipment repair at a smith: what it costs and what it sends

The shop window's Repair button arms a repair cursor (CIFStore_OnRepairButton
5B1C00, cursor 0x96; a second press puts it away) and every item clicked
while it is armed is judged by CIFItemSlot_DispatchActivation (567290): a
damaged item sends 0x746F [u32 npcGid][u8 1][u8 slot], an item whose magic
options forbid repair raises a local 0xB46F [2][0x11], and anything else is
ignored; the cursor stays armed throughout. Repair All (CIFStore_OnRepairAllButton 5B2B10) totals the cost of
every equipped and carried item, says there is nothing to repair when the
total is zero, and after its confirmation sends 0x746F [u32 npcGid][u8 2]
(CGInterface_SendNpcRepairRequest746F_758C 693860). 0xB46F answers [1] or
[2, category-13 notice]; durability and gold arrive on their own packets.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { WireFrame } from "@/engine/contracts/network";
import { itemMaxDurability } from "@/engine/foundation/ui/item-tooltip-stats";
import { constantNativeNotice } from "./native-notice";
import type { SystemNotice } from "./system-notices";

export const REPAIR_REQUEST_OPCODE = 0x746f;
export const REPAIR_RESPONSE_OPCODE = 0xb46f;
export const REPAIR_ONE_SLOT = 1;
export const REPAIR_ALL_SLOTS = 2;
// 567290 dispatches [2][0x11] to its own 0xB46F handler: options forbid repair.
export const REPAIR_REFUSED_BY_OPTIONS = 0x11;
// CSOItem_CalculateRepairCost clamps the per-point price here.
// The float32 9.99999968e+37f at C461B0.
const MAX_REPAIR_POINT_PRICE = 9.999999680285692e37;
// The accessory families 789630 and 59D940 never price (TypeID3 5 and 12).
const ACCESSORY_FAMILY = 5;
const AVATAR_ACCESSORY_FAMILY = 12;

/*
================
repairPriced

The items CSOItem_CalculateRepairCost (789630) prices: equipment that is
not an accessory. It reads neither itemdata CanRepair nor the job suit
family; those gate only the one-item click (repairClick) and the server.
================
*/
export function repairPriced( item: InventoryItem ): boolean {
	const word = item.typeFlags, family = word >>> 7 & 15;
	if ( (word & 2) !== 0 || (word & 0x1c) !== 0x0c || (word & 0x60) !== 0x20 ) return false;
	return family !== ACCESSORY_FAMILY && family !== AVATAR_ACCESSORY_FAMILY;
}

/*
================
repairOptionsAllow

CSOItem_MagicOptionsAllowRepair (78B4A0), CGItemEquip_CanRepair's option
half: only equipment is judged; a "-" option named MATTR_NOT_REPARABLE, or
MATTR_REPAIR with one charge or fewer left, forbids repair.
================
*/
export function repairOptionsAllow( item: InventoryItem ): boolean {
	const word = item.typeFlags;
	if ( (word & 2) !== 0 || (word & 0x1c) !== 0x0c || (word & 0x60) !== 0x20 ) return true;
	const references = item.magicReferences ?? [];
	for ( const encoded of item.magic ?? [] ) {
		const bits = BigInt( encoded ), ref = references.find( r => r.paramId === Number( bits & 65535n ) );
		if ( !ref ) continue;
		if ( ref.paramName.includes( "-" ) && ref.optionName === "MATTR_NOT_REPARABLE" ) return false;
		if ( ref.optionName === "MATTR_REPAIR" && Number( bits >> 32n ) <= 1 ) return false;
	}
	return true;
}

/*
================
repairClick

What clicking an item with the armed repair cursor does (567290): "send" a
one-slot repair, "refuse" with the local option notice, or "ignore". The
item gate is itemdata CanRepair (RefObjData +0xAA, token 22); a whole item
gives no message, as natively.
================
*/
export function repairClick( item: InventoryItem | undefined ): "send" | "refuse" | "ignore" {
	if ( !item || (item.tooltip?.fields.canRepair ?? 0) === 0 ) return "ignore";
	if ( !repairOptionsAllow( item ) ) return "refuse";
	return (item.durability ?? 0) < itemMaxDurability( item ) ? "send" : "ignore";
}

/*
================
itemRepairCost

CSOItem_CalculateRepairCost (789630): CostRepair / maximum per missing
point as a float32, at least 1, truncated over the missing points, plus
CostRevive for a broken item, which repairs from 1. 0 when nothing is
missing.
================
*/
export function itemRepairCost( item: InventoryItem ): number {
	if ( !repairPriced( item ) ) return 0;
	const fields = item.tooltip?.fields ?? {}, maximum = itemMaxDurability( item );
	let current = item.durability ?? 0, revive = 0;
	if ( current === 0 ) {
		current = 1;
		revive = fields.reviveCostB8 ?? 0;
	}
	const missing = maximum - current;
	if ( missing <= 0 || maximum <= 0 ) return 0;
	let price = Math.fround( ((fields.repairCostB4 ?? 0) >>> 0) / maximum );
	if ( !(price >= 1) ) price = 1;
	else if ( price > MAX_REPAIR_POINT_PRICE ) price = MAX_REPAIR_POINT_PRICE;
	return Math.trunc( missing * price ) + revive;
}

/*
================
repairAllCost

What Repair All asks for: the cost of every equipped and carried item
whose magic options allow repair (59D940 for the bag, 593500 for the
equipment, both through 78B4A0).
================
*/
export function repairAllCost( items: readonly InventoryItem[] ): number {
	let total = 0;
	for ( const item of items ) {
		if ( repairOptionsAllow( item ) ) total += itemRepairCost( item );
	}
	return total;
}

/*
================
repairRequest

0x746F for one slot (its inventory slot number) or for everything.
================
*/
export function repairRequest(
	npc: number,
	mode: typeof REPAIR_ONE_SLOT | typeof REPAIR_ALL_SLOTS,
	slot = 0
): WireFrame {
	if (
		!Number.isInteger( npc ) || npc < 1 || npc > 0xffffffff || !Number.isInteger( slot ) || slot < 0 || slot > 255
	) {
		throw Error( "Invalid repair request" );
	}
	const payload = new Uint8Array( mode === REPAIR_ONE_SLOT ? 6 : 5 );
	new DataView( payload.buffer ).setUint32( 0, npc, true );
	payload[4] = mode;
	if ( mode === REPAIR_ONE_SLOT ) payload[5] = slot;
	return { opcode: REPAIR_REQUEST_OPCODE, payload };
}

/*
================
repairNotice

0xB46F's refusal through the category-13 notice table (689420).
================
*/
export function repairNotice( opcode: number, p: Uint8Array ): SystemNotice | null {
	if ( opcode !== REPAIR_RESPONSE_OPCODE || p[0] === 1 ) return null;
	if ( p.length !== 2 || p[0] !== 2 ) throw Error( "Invalid repair refusal" );
	return constantNativeNotice( 13, p[1]! );
}
