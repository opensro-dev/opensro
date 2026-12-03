/*
===========================================================================

siege-tablet.ts - the fortress tablets, guard scrolls and flags: a ground pick

The fortress war's ground items (ITEM_FORT_TABLET_*, TID 3/3/3/6, the
guard scrolls ITEM_COS_GUARD_*, TID 3/3/3/7, and the flags
ITEM_FORT_*_FLAG, TID 3/3/3/9) are thrown at a picked ground point. The
v1.150 client (CIFInventory_OnItemLeftClickOrDrag, jump table 56181C:
TID4 6 -> 560C66, 7 -> 560A72, 9 -> 5613D3) first judges the use locally,
refusing it through a 0xB5BD answer it dispatches to itself, then arms
ground targeting with the item's slot and no confirm box; the ground
click (51A150 for guards and flags, 51A5DA for tablets) sends the use
(CIFInventory_ExecuteItemAction 6961B0, jump table 697198: TID4 6 ->
696EE8, 7 and 9 -> 696E46) with {u32 fortress, u16 region,
f32 x, y, z} behind {u8 slot, u16 type}: the war participation record's
fortress (8645E0) and the picked point. With no guild, or with the item
on cooldown, nothing happens at all (the send's cooldown check is
inventory.use's, as for every item).

This module owns the pure parts: the local judgement, the click's
judgement and the request tail, and the armed placement (which bag row
waits for its ground click). The worker arms and judges the click; the
server's siege summon check (action/siege_tablet.go) stays authoritative.

CIFInventory_ItemUsePredicate_5529E0 (read in asm) tests the item
record's requirement bitmask (+0x2AC, Param5) against six
character-state checks (827DB0..827EA0 on the 0xCED160 manager) and
passes when any selected check passes. The six checks are the
fortress roles themselves (827DB0 = role 1, 827E10 = role 4, ...):
each selected check compares the guild member record's role byte
for equality, and a member holds one role, so the predicate is the
member's role byte AND the item's mask - the same test the
server's repair admission runs. Its refusal is
UIIT_STT_FORT_ITEMUSE_ERROR_POSITION. The point a click picks is
still the server's own range and ground checks to judge.

===========================================================================
*/
import { fortressActive, type FortressState, localFortress } from "./fortress";
import { nativeDistanceSquared } from "@/engine/foundation/world/world-space";

// The local refusals' low bytes (0x18xx, item notice category 1).
export const SIEGE_GROUND_REFUSAL_POSITION = 0xe0; // 5529E0 fails
export const SIEGE_GROUND_REFUSAL_NOT_IN_FORTRESS = 0xe1; // no war participation record
export const SIEGE_GROUND_REFUSAL_NO_WAR = 0xe2; // a tablet or flag while no fortress war runs
export const SIEGE_GROUND_REFUSAL_NOT_HOLDER = 0xe5; // a guard scroll, the guild not occupying
export const SIEGE_GROUND_REFUSAL_WAR_RUNNING = 0xee; // a guard scroll while the war runs
export const SIEGE_GROUND_REFUSAL_OUT_OF_RANGE = 0xd8; // the click past Range less 5.0
export const SIEGE_GROUND_REFUSAL_NO_GROUND = 0xd9; // the click hits no ground, or the player

// 51A150 / 51A5DA subtract 5 (integer, at 51A24D) from the item's
// Range (itemdata +0x23C) and square it against the player-to-point
// squared distance, and refuse a point whose squared distance is at
// most 0.25 (BCEAE8).
const CLICK_RANGE_MARGIN = 5;
const CLICK_MIN_DISTANCE_SQUARED = 0.25;
// 56181C's ground items: TID 3/3/3 (an item, expendable, the fortress
// group) and the fourth TypeID that names each.
const ITEM_TYPE_MASK = 0x7c, ITEM_TYPE_EXPENDABLE = 0x6c;
const SIEGE_GROUND_GROUP = 3;
const SIEGE_TID4_TABLET = 6, SIEGE_TID4_GUARD = 7, SIEGE_TID4_FLAG = 9;

export type SiegeGroundKind = "tablet" | "guard" | "flag";

/*
================
SiegeGroundPoint

A ground point in the frame the pick produces (pick-destination.ts):
its region and the region-local coordinates.
================
*/
export interface SiegeGroundPoint {
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/*
================
siegeGroundKind

56181C tells the ground items apart by the item's fourth TypeID: 6 a
fortress tablet, 7 a guard scroll, 9 a flag (TID 3/3/3 in all).
================
*/
export function siegeGroundKind( flags: number ): SiegeGroundKind | undefined {
	if ( (flags & ITEM_TYPE_MASK) !== ITEM_TYPE_EXPENDABLE ) return undefined;
	const group = flags >>> 7 & 15, subtype = flags >>> 11 & 31;
	if ( group !== SIEGE_GROUND_GROUP ) return undefined;
	if ( subtype === SIEGE_TID4_TABLET ) return "tablet";
	if ( subtype === SIEGE_TID4_GUARD ) return "guard";
	if ( subtype === SIEGE_TID4_FLAG ) return "flag";
	return undefined;
}

/*
================
SiegeGroundPlan

The local judgement: a refusal's low byte, or the fortress the pick
sends for and the item's Range the click is judged against.
================
*/
export type SiegeGroundPlan =
	| { readonly refusal: number; }
	| { readonly fortress: number; readonly range: number; };

/*
================
SiegeGroundInput
================
*/
export interface SiegeGroundInput {
	readonly kind: SiegeGroundKind;
	readonly fortress: FortressState;
	// The local guild (its name is the occupying guild test). A use with
	// no guild never reaches the judgement (nothing happens at all).
	readonly guild: { readonly id: number; readonly name: string; };
	// The item's Range (itemdata +0x23C).
	readonly range: number;
	// The item's requirement bitmask (itemdata +0x2AC, Param5): the
	// fortress roles the item names (see the banner).
	readonly roleMask: number;
	// The local guild member's fortress role byte (0 when the member
	// holds no fortress role).
	readonly role: number;
}

/*
================
siegeGroundPlan

560C66 / 560A72 / 5613D3's judgement in its order: no war participation
record (0xE1); a tablet or flag with no fortress war running (0xE2; the
flag's 5613E4 makes the tablet's test), a guard scroll
with one running (0xEE); a guard scroll whose guild is not the
fortress's occupying guild (0xE5); the 5529E0 role predicate (0xE0).
================
*/
export function siegeGroundPlan( input: SiegeGroundInput ): SiegeGroundPlan {
	const here = localFortress( input.fortress );
	if ( !here ) return { refusal: SIEGE_GROUND_REFUSAL_NOT_IN_FORTRESS };
	const war = fortressActive( input.fortress );
	if ( input.kind !== "guard" && !war ) return { refusal: SIEGE_GROUND_REFUSAL_NO_WAR };
	if ( input.kind === "guard" && war ) return { refusal: SIEGE_GROUND_REFUSAL_WAR_RUNNING };
	if ( input.kind === "guard" ) {
		const holder = input.fortress.wars.find( row => row.id === here.id )?.name;
		if ( !holder || holder !== input.guild.name ) return { refusal: SIEGE_GROUND_REFUSAL_NOT_HOLDER };
	}
	if ( (input.role & input.roleMask) === 0 ) return { refusal: SIEGE_GROUND_REFUSAL_POSITION };
	return { fortress: here.id, range: input.range };
}

/*
================
siegeGroundClickRefusal

The ground click's judgement (51A150 / 51A5DA): 0 when the point sends.
No ground under the cursor, or the point on the player, refuses 0xD9;
past the item's Range, less 5.0, refuses 0xD8.
================
*/
export function siegeGroundClickRefusal(
	pose: SiegeGroundPoint,
	picked: SiegeGroundPoint | null,
	range: number
): number {
	if ( !picked ) return SIEGE_GROUND_REFUSAL_NO_GROUND;
	const squared = nativeDistanceSquared( pose, picked );
	if ( squared <= CLICK_MIN_DISTANCE_SQUARED ) return SIEGE_GROUND_REFUSAL_NO_GROUND;
	const reach = range - CLICK_RANGE_MARGIN;
	if ( squared > reach * reach ) return SIEGE_GROUND_REFUSAL_OUT_OF_RANGE;
	return 0;
}

/*
================
siegeGroundTail

696EE8 / 696E46: the participation record's fortress (u32), then the
picked point: region u16, then x, y, z f32, all little-endian, appended
to the ordinary [u8 slot][u16 type] request.
================
*/
export function siegeGroundTail(
	fortress: number,
	region: number,
	x: number,
	y: number,
	z: number
): Uint8Array {
	if ( !Number.isInteger( fortress ) || fortress < 0 || fortress > 0xffffffff ) {
		throw Error( "Invalid siege fortress" );
	}
	if ( !Number.isInteger( region ) || region < 1 || region > 0xffff ) throw Error( "Invalid siege region" );
	if ( ![ x, y, z ].every( Number.isFinite ) ) throw Error( "Invalid siege point" );
	const tail = new Uint8Array( 18 ), view = new DataView( tail.buffer );
	view.setUint32( 0, fortress, true );
	view.setUint16( 4, region, true );
	view.setFloat32( 6, x, true );
	view.setFloat32( 10, y, true );
	view.setFloat32( 14, z, true );
	return tail;
}

/*
================
SiegeGroundArm

The armed bag row and what its click sends against: the fortress the
use names and the item's Range.
================
*/
export interface SiegeGroundArm {
	readonly slot: number;
	readonly refObjId: number;
	readonly fortress: number;
	readonly range: number;
}

/*
================
createSiegeGroundPlacement

The armed tablet or guard scroll waiting for its ground click. Arming
replaces any earlier arm; a click that sends, or a disarm, ends it.
================
*/
export function createSiegeGroundPlacement() {
	let current: SiegeGroundArm | null = null;
	/*
	================
	disarm
	================
	*/
	function disarm(): void {
		current = null;
	}
	return {
		/*
		================
		arm

		Arms the bag row under its judgement; replaces any earlier arm.
		================
		*/
		arm( next: SiegeGroundArm ): void {
			current = next;
		},
		disarm,
		/*
		================
		armed

		The armed bag row, or null.
		================
		*/
		armed(): SiegeGroundArm | null {
			return current;
		}
	};
}
