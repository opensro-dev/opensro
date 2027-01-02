/*
===========================================================================

ground-item.ts - native ground-item widths, labels and pickup selection

===========================================================================
*/
import type { EntityState } from "@/engine/contracts/world";
import { worldDelta } from "@/engine/foundation/world/world-space";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { isPetGearRef } from "./inventory-item";
import { jobWarGoodsOwner } from "@/engine/foundation/gameplay/jobwar";

// The alchemy quest's items (ITEM_QNO_RM_ARCHEMY_1..8), the one quest
// class drop a party shares; the server names them by codename.
const ALCHEMY_QUEST_REF_FIRST = 24171;
const ALCHEMY_QUEST_REF_LAST = 24178;

/*
================
isSurvivalPowerEgg

Port-only asset choice in the server-flagged arena's private courtyard.
The ordinary Easter item keeps its native drop model everywhere else.
================
*/
export function isSurvivalPowerEgg( refObjId: number, regionId: number, worldId: number ): boolean {
	const definition = worldId & 65535;
	return refObjId === 9272 && regionId === 25580 && (definition === 30 || definition === 31);
}
/*
================
isGoldGroupType

Group 0x280 (TID 3.3.5) is one wire width: the native readers take a u32
amount for every row of it (CIItem_ParseSpawnPacket 86E63E, CSOItem 78C9E4,
the party loot notice 7511C0).
================
*/
export function isGoldGroupType( typeFlags: number ): boolean {
	return (typeFlags & 0x60) === 0x60 && (typeFlags & 0x780) === 0x280;
}
/*
================
isGoldHeapType

A gold heap (TID 3.3.5.0, ITEM_ETC_GOLD_*): the group without the later shop
tokens (TID4 1, ITEM_ETC_SD_TOKEN_*), which v1.188 excludes the same way
(CGItem_IsGold 483159..483163). Native data holds only heaps; server
wire.IsGoldHeap is the same rule.
================
*/
export function isGoldHeapType( typeFlags: number ): boolean {
	return isGoldGroupType( typeFlags ) && (typeFlags & 0xf800) !== 0x800;
}

/*
================
isPersonalQuestDrop

A quest item (TID 3.3.9): while it is reserved, only its owner may take
it, whatever the party shares. Server isPersonalQuestPickupItem is the
same rule, and leaves out the pet gear rows that wear the class.
================
*/
function isPersonalQuestDrop( typeFlags: number, refObjId: number ): boolean {
	const alchemy = refObjId >= ALCHEMY_QUEST_REF_FIRST && refObjId <= ALCHEMY_QUEST_REF_LAST;
	return (typeFlags & 0x7fe) === 0x4ec && !alchemy && !isPetGearRef( refObjId );
}

/*
================
reservedDropAllows

Whether a drop reserved to an owner is local's to take: its own, or one a
sharing party member may pass on, which a quest item never is. party holds
the object ids whose drops the server may share with local.
================
*/
export function reservedDropAllows( drop: EntityState, localGid: number, party: ReadonlySet<number> ): boolean {
	const item = drop.groundItem;
	if ( !item?.ownerJid ) return false;
	return item.ownerJid === localGid ||
		(party.has( item.ownerJid ) && !isPersonalQuestDrop( item.typeFlags, drop.refObjId ));
}

/*
================
Pickup item kinds

Port-only, not native: the Experimental pickup-pet item filter's kinds
(#841). The native loop knows only three categories (cos-pickup's
pickupCategory); these kinds refine them from the same type word, using
only rules this codebase already documents, so a drop's kind never needs
the item catalog. Gold is the heap rule above; equipment is the 0x20
band; the remaining kinds sit in the expendable class
((typeFlags & 0x1c) === 0xc, the class bits decodeGroundItem and
autoPotionItemSlot read), split by TID3: 1 and 2 are the potion bands
(autoPotionItemSlot's consumables), 10 the elixirs and lucky powder and
11 the stones and tablets (container-transfer's ELIXIR_TYPE 0x0d6c,
LUCKY_POWDER_TYPE 0x156c, MAGIC_STONE_TYPE 0x0dec, ATTRIBUTE_STONE_TYPE
0x15ec and the tablet word 0x1dec). Players asked for the stones and the
event items on their own: the stones are TID4 1, 2 and 7 (magic, attribute
and the special ones, such as Luck and Immortal), the event items share
the plain 3/3/9 word and are known by their RefObjID. Everything else the native
loop may take is Other; quest-special drops (group 0x400) stay Other here and are
still refused by the native category gate before any filter is asked.
================
*/
export const PICKUP_KIND_GOLD = 1;
export const PICKUP_KIND_EQUIPMENT = 2;
export const PICKUP_KIND_ALCHEMY = 4;
export const PICKUP_KIND_POTIONS = 8;
export const PICKUP_KIND_OTHER = 16;
export const PICKUP_KIND_PET_GEAR = 32;
export const PICKUP_KIND_STONES = 64;
export const PICKUP_KIND_EVENT = 128;
export const PICKUP_KIND_ALL = 255;

const TID3_ELIXIRS = 10;
const TID3_STONES = 11;
// Magic stones, attribute stones and the special stones of TID3 11.
const STONE_TID4: readonly number[] = [ 1, 2, 7 ] as const;
// The Jewel Box and the winter event's snowflake (published-identities.json).
const EVENT_REFS: readonly number[] = [ 3862, 640028 ] as const;

/*
================
pickupItemKind

The filter kind of one drop's type word (and RefObjID for port-only attack-pet
gear and the event items, which share the 3/3/9 ETC type word). Exactly one bit
per drop.
================
*/
export function pickupItemKind( typeFlags: number, refObjId = 0 ): number {
	if ( isPetGearRef( refObjId ) ) return PICKUP_KIND_PET_GEAR;
	if ( EVENT_REFS.includes( refObjId ) ) return PICKUP_KIND_EVENT;
	if ( isGoldHeapType( typeFlags ) ) return PICKUP_KIND_GOLD;
	if ( (typeFlags & 0x60) === 0x20 ) return PICKUP_KIND_EQUIPMENT;
	if ( (typeFlags & 0x60) === 0x60 && (typeFlags & 0x1c) === 0xc ) {
		const tid3 = (typeFlags >>> 7) & 15;
		if ( tid3 === TID3_STONES && STONE_TID4.includes( typeFlags >>> 11 ) ) return PICKUP_KIND_STONES;
		if ( tid3 === TID3_ELIXIRS || tid3 === TID3_STONES ) return PICKUP_KIND_ALCHEMY;
		if ( tid3 === 1 || tid3 === 2 ) return PICKUP_KIND_POTIONS;
	}
	return PICKUP_KIND_OTHER;
}
// CIItem_ParseSpawnPacket 0x86e4e0; server item/wire/grounditemrow.go.
export function decodeGroundItem( p: Uint8Array, typeFlags: number, appear: boolean, name: string ): EntityState {
	const v = viewOf( p );
	let o = 0;
	function take( n: number ) {
		if ( o + n > p.length ) throw new Error( "Truncated ground item" );
		const at = o;
		o += n;
		return at;
	}
	const u8 = () => v.getUint8( take( 1 ) ),
		u16 = () => v.getUint16( take( 2 ), true ),
		u32 = () => v.getUint32( take( 4 ), true );
	function f32() {
		const n = v.getFloat32( take( 4 ), true );
		if ( !Number.isFinite( n ) ) throw new Error( "Invalid ground item position" );
		return n;
	}
	if ( (typeFlags & 2) || (typeFlags & 0x1c) !== 0xc ) throw new Error( "Invalid ground item type" );
	const refObjId = u32(), band = typeFlags & 0x60, group = typeFlags & 0x780;
	let goldAmount = 0, suffix = "";
	if ( band === 0x20 ) u8();
	else if ( band === 0x60 && [ 0x400, 0x480 ].includes( group ) ) {
		const n = u16(), at = take( n );
		if ( n ) suffix = new TextDecoder( "windows-1252" ).decode( p.subarray( at, at + n ) ).split( "\0" )[0]!;
	} else if ( isGoldGroupType( typeFlags ) ) goldAmount = u32();
	const gid = u32(),
		regionId = u16(),
		x = f32(),
		y = f32(),
		z = f32(),
		heading = u16(),
		hasOwner = u8(),
		ownerJid = hasOwner ? u32() : undefined,
		tint = u8(),
		appearFlag = appear ? u8() : undefined;
	const claimant = appearFlag === 5 || appearFlag === 6 ? u32() : undefined,
		claimantGid = appearFlag === 5 ? claimant : undefined;
	// Port-only, not native (SRO_JOB_WAR): the war's goods name the
	// caravan, not the server's marker.
	if ( suffix ) name += (group === 0x400 ? "(*" : "(") + jobWarGoodsOwner( suffix ) + ")";
	if ( !gid || o !== p.length ) throw new Error( "Invalid ground item length/identity" );
	return {
		gid,
		refObjId,
		kind: "ground-item",
		regionId,
		x,
		y,
		z,
		heading,
		name,
		groundItem: {
			typeFlags,
			goldAmount,
			ownerJid,
			tint,
			appear: appearFlag,
			...(claimantGid ? { claimantGid } : {})
		}
	};
}

/*
================
isDropInAppear

Whether a ground item's wire appear byte presents it dropping in, as
opposed to already standing where it lies: 1 is a fresh drop (5 and 6
are its claimant forms), 0 already stands, and a grouped visibility
list carries no byte at all. The drop sound and the gold fanfare
belong to the drop-in only: the grouped spawn handler suppresses the
same fanfare for its items (86DC10, entities.ts), and the server's
in-range arrival form (action/ground_scope.go) carries the byte clear
for exactly this distinction (#5900).
================
*/
export function isDropInAppear( appear: number | undefined ): boolean {
	return appear !== undefined && appear !== 0;
}

// 86E0D0: the pickup shortcut scans unclaimed items within a strict 50-unit 3D range.
// Port-only: one the junk row hides is not on this player's ground.
export function nearestGroundItem(
	entities: readonly EntityState[],
	origin: import("@/engine/contracts/gameplay").Pose
): number {
	let best = 50, gid = 0;
	for ( const entity of entities ) {
		const item = entity.groundItem;
		if ( !item || item.claimantGid || item.hidden || !entity.gid ) continue;
		const distance = groundItemDistance( entity, origin );
		if ( distance < best ) {
			best = distance;
			gid = entity.gid;
		}
	}
	return gid;
}
export function groundItemDistance(
	entity: EntityState,
	origin: Pick<EntityState, "regionId" | "x" | "y" | "z">
): number {
	const [rawDx, rawDz] = worldDelta( origin, entity );
	const dx = Math.fround( rawDx );
	const dz = Math.fround( rawDz ),
		dy = Math.fround( entity.y - origin.y );
	return Math.fround( Math.sqrt( Math.fround( dx * dx + dy * dy + dz * dz ) ) );
}

/*
================
sunSealDrop

Port-only, not native (#1640): whether an item codename is a degree-9
or higher Seal of Sun equipment piece. The codename carries the seal
the way the catalogue writes it: _<degree>_<tier letter>_RARE, with
armor slot letters in between (ITEM_CH_M_CLOTHES_09_AA_C_RARE). Degree
and tier agree with the itemClass fields (the server reads those); the
ground spawn carries no fields, so the name is the derivation here.
================
*/
export function sunSealDrop( codename: string ): boolean {
	const match = /_(\d+)_(?:[A-Z]+_)?([ABC])_RARE$/.exec( codename );
	return match !== null && Number( match[1] ) >= 9 && match[2] === "C";
}

/*
================
junkDrop

Port-only, custom: whether an item codename is an ordinary potion or pill,
an arrow or bolt, an alchemy material or the plain return scroll. Gold, gear,
elixirs, stones, tablets and everything not named here is not junk. By name,
because the type words of these classes also hold quest items and paid
potion bags.
================
*/
export function junkDrop( codename: string ): boolean {
	return /^ITEM_ETC_(?:(?:HP|MP|ALL)_POTION|CURE_(?:ALL|RANDOM))_\d+$/.test( codename ) ||
		/^ITEM_ETC_(?:AMMO_(?:ARROW|BOLT)_01|ARCHEMY_MATERIAL_\w+|SCROLL_RETURN_01)$/.test( codename );
}
