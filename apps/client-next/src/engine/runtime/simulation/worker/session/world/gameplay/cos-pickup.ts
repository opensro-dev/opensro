/*
===========================================================================

cos-pickup.ts - native cash-pet pickup selection and acknowledgement lifetime

77D7D0 admits drops, 77DBA0 selects the nearest candidate, 77DFA0 sends tag 8,
and 77DD10 releases pending commands. The server still owns range, inventory,
reservation and grant validation. Simulation time owns every retry deadline.

Port-only, not native (#841): the Experimental pickup-pet item filter may
narrow which drops this loop proposes, above the server-owned category
byte in commandMode. It never widens a proposal, never touches the byte,
and manual pickup commands do not pass through here.

===========================================================================
*/
import type { CosRecord } from "@/engine/contracts/gameplay";
import { isGoldHeapType, PICKUP_KIND_PET_GEAR, pickupItemKind } from "@/engine/foundation/gameplay/ground-item";
import { matchesPetGearFilter, type PetGearFilter } from "@/engine/foundation/gameplay/pet-gear-filter";
import type { WireFrame } from "@/engine/contracts/network";
import type { EntityState, WorldEvent } from "@/engine/contracts/world";
import { groundItemDistance } from "@/engine/foundation/gameplay/ground-item";
import { sameCoordinateSpace } from "@/engine/foundation/world/world-space";
import { COS_COMMAND_REQUEST_OPCODE } from "@/engine/contracts/opcodes";

const PICKUP_ENABLED = 0x80;
const PICKUP_PUBLIC = 0x40;
const PICKUP_GOLD = 1;
const PICKUP_EQUIPMENT = 2;
const PICKUP_OTHER = 4;
const PICKUP_RANGE = 500;
const DROP_RETRY_MS = 5000;
const PET_RETRY_MS = 3000;
// Port-only: how long a drop the owner's full player bag
// refused (0xB5) stays out of the proposal set, unless bag space changes
// first. The player bag can free space without a pet receipt (a sale, a
// manual drop), so the hold also ends on its own.
const OWNER_BAG_RETRY_MS = 30000;

/*
================
PickupFrame
================
*/
interface PickupFrame {
	readonly now: number;
	readonly local?: EntityState;
	readonly records: Iterable<CosRecord>;
	readonly sharedOwners: ReadonlySet<number>;
	readonly read: ( gid: number ) => EntityState | undefined;
	// Port-only (#841): the Experimental filter's kind mask
	// (ground-item's PICKUP_KIND bits). Undefined is the native loop:
	// every natively admitted drop may be proposed.
	readonly pickupKinds?: number;
	// Port-only (SRO_ATTACK_PET_EXPANSION): detailed pet-gear filter rules
	// applied to PICKUP_KIND_PET_GEAR drops while pickupKinds is active.
	readonly petGearFilter?: PetGearFilter;
}

/*
================
PickupResult
================
*/
interface PickupResult {
	readonly gid: number;
	readonly itemGid?: number;
	readonly selector: number;
	readonly subtype: number;
	readonly result?: number;
}

/*
================
pickupCategory

77D7EA excludes quest-special drops before categorization. Gold and equipment
use the same RefObj type bits as the shared ground-item decoder.
================
*/
function pickupCategory( type: number ): number {
	if ( (type & 0x60) === 0x60 && (type & 0x780) === 0x400 ) return 0;
	if ( isGoldHeapType( type ) ) return PICKUP_GOLD;
	return (type & 0x60) === 0x20 ? PICKUP_EQUIPMENT : PICKUP_OTHER;
}

/*
================
cosPickupRequest
================
*/
export function cosPickupRequest( gid: number, target: number ): WireFrame {
	if ( ![ gid, target ].every( value => Number.isInteger( value ) && value > 0 && value <= 0xffffffff ) ) {
		throw Error( "Invalid COS pickup identity" );
	}
	const payload = new Uint8Array( 9 ), view = new DataView( payload.buffer );
	view.setUint32( 0, gid, true );
	payload[4] = 8;
	view.setUint32( 5, target, true );
	return { opcode: COS_COMMAND_REQUEST_OPCODE, payload };
}

/*
================
createCosPickup
================
*/
export function createCosPickup() {
	const drops = new Set<number>();
	// Targets a refusal retired (77DD10 retire class): out of the
	// proposal set until the item actually leaves the world. A spawn
	// republication of the same entity must not resurrect them.
	const retired = new Set<number>();
	const pending = new Map<number, number>();
	const receipts = new Set<number>();
	const dropRetry = new Map<number, number>();
	const petRetry = new Map<number, number>();
	const bagFull = new Set<number>();
	// Port-only: drops refused with 0xB5, the owner's
	// player bag is full, mapped to the time their hold ends. 0xB5 names
	// only the drop that must enter the owner's bag (a personal quest
	// item, server cosground.go sharePetPickup); the pet's own bag still
	// has room, so the pet keeps picking up everything else. Pausing the
	// whole pet here (as for 0xB4) starved every other drop behind one
	// quest item (a player report: a Sun staff left on the ground).
	const ownerBagFull = new Map<number, number>();
	return {
		/*
================
track
================
		*/
		track( event: Extract<WorldEvent, { kind: "spawn" | "despawn"; }> ) {
			if ( event.kind === "spawn" ) {
				if ( event.entity.groundItem ) drops.add( event.entity.gid );
				return;
			}
			drops.delete( event.gid );
			retired.delete( event.gid );
			dropRetry.delete( event.gid );
			pending.delete( event.gid );
			receipts.delete( event.gid );
			petRetry.delete( event.gid );
			bagFull.delete( event.gid );
			ownerBagFull.delete( event.gid );
			for ( const [gid, target] of pending ) {
				if ( target === event.gid ) {
					pending.delete( gid );
					receipts.delete( gid );
				}
			}
		},
		/*
================
step

One request per pet and one claimant per drop. Sorting preserves the native
ordered-map tie break independently of the browser's spawn arrival order.
================
		*/
		step( frame: PickupFrame ): WireFrame[] {
			const local = frame.local;
			if ( !local || local.appearanceState?.[0] === 2 ) return [];
			const frames: WireFrame[] = [], claimed = new Set( pending.values() );
			for ( const record of frame.records ) {
				const mode = record.commandMode ?? 0, pet = frame.read( record.gid );
				if (
					record.band !== 4 || record.dead || !record.hp || !(mode & PICKUP_ENABLED) ||
					!pet || pet.ownerGid !== local.gid || pet.refObjId !== record.refObjId || pet.moving ||
					pending.has( record.gid ) || (petRetry.get( record.gid ) ?? 0) > frame.now
				) continue;
				let target = 0, best = PICKUP_RANGE;
				for ( const gid of [ ...drops ].sort( ( a, b ) => a - b ) ) {
					const item = frame.read( gid ), drop = item?.groundItem;
					const category = drop ? pickupCategory( drop.typeFlags ) : 0;
					if (
						!item || !drop || drop.claimantGid || claimed.has( gid ) || retired.has( gid ) ||
						(dropRetry.get( gid ) ?? 0) > frame.now || (ownerBagFull.get( gid ) ?? 0) > frame.now ||
						!(mode & category)
					) continue;
					// Port-only (#841): the item filter narrows the native
					// admission above; it can only ever refuse a proposal.
					if ( frame.pickupKinds !== undefined ) {
						const kind = pickupItemKind( drop.typeFlags, item.refObjId );
						if ( (frame.pickupKinds & kind) === 0 ) continue;
						if (
							kind === PICKUP_KIND_PET_GEAR && frame.petGearFilter &&
							!matchesPetGearFilter( item.refObjId, drop.tint, frame.petGearFilter )
						) continue;
					}
					if ( bagFull.has( record.gid ) && category !== PICKUP_GOLD ) {
						continue;
					}
					const owned = drop.ownerJid === local.gid ||
						!!drop.ownerJid && frame.sharedOwners.has( drop.ownerJid );
					if ( drop.ownerJid && !owned || !owned && !(mode & PICKUP_PUBLIC) ) continue;
					if ( !sameCoordinateSpace( item.regionId, pet.regionId ) ) continue;
					const distance = groundItemDistance( item, pet );
					if ( distance < best ) {
						best = distance;
						target = gid;
					}
				}
				if ( !target ) continue;
				pending.set( record.gid, target );
				receipts.delete( record.gid );
				claimed.add( target );
				frames.push( cosPickupRequest( record.gid, target ) );
			}
			return frames;
		},
		/*
================
receipt

The committed B06D grant precedes B69E completion. It updates the pet bag
without releasing a concurrently pending manual inventory transaction.
Accept one receipt per submitted automatic command, never a replay.
================
		*/
		receipt( gid: number ): boolean {
			if ( !pending.has( gid ) || receipts.has( gid ) ) return false;
			receipts.add( gid );
			return true;
		},
		/*
================
result

Port-only, not native (owner 2026-11-21: the default, no row): the
original answers 0xB4/0xB5 by sending the disable-setting request
(DropItemManager_ApplyCosPickupResult 0x77DE3D -> CosEntryPanel_
SendCashPetPickupSetting 0x6A1B10: 0x705B selector 2 with commandMode
bit 0x80 cleared), which turns pickup off. Here pickup stays on: 0xB4 (the pet's
bag is full) pauses non-gold item pickup for that pet until spaceChanged
fires, so gold pickup continues without spamming 0x769E; 0xB5 (the owner's
player bag is full) holds back only the refused drop, since every other
drop still fits the pet's own bag.
================
		*/
		result( result: PickupResult, now: number ): void {
			if ( result.selector !== 8 || !result.itemGid ) return;
			const target = pending.get( result.gid );
			if ( target !== undefined && target !== result.itemGid ) return;
			pending.delete( result.gid );
			receipts.delete( result.gid );
			const code = result.subtype === 1 ? 1 : result.result;
			if ( [ 1, 2, 3, 0x12, 0x39, 0xb1 ].includes( code ?? 0 ) ) {
				drops.delete( result.itemGid );
				retired.add( result.itemGid );
			} else if ( code === 0x13 || code === 0x99 ) dropRetry.set( result.itemGid, now + DROP_RETRY_MS );
			else if ( code === 0x9c ) {
				// Port-only: an item-share party answers 0x9C
				// for a drop it cannot land yet (a quest item for a full owner
				// bag, a full peer pet). Pausing the pet re-proposed the same
				// nearest drop every 3 s and starved every other one; holding
				// back that drop lets the pet take the rest meanwhile.
				dropRetry.set( result.itemGid, now + DROP_RETRY_MS );
			} else if ( code === 0x14 ) petRetry.set( result.gid, now + PET_RETRY_MS );
			else if ( code === 0xb5 ) ownerBagFull.set( result.itemGid, now + OWNER_BAG_RETRY_MS );
			else if ( code === 0xb4 ) {
				bagFull.add( result.gid );
				dropRetry.set( result.itemGid, now + DROP_RETRY_MS );
			}
		},
		/*
================
spaceChanged

Clears the full-bag pauses when pet or player bag space changes.
================
		*/
		spaceChanged( gid?: number ) {
			if ( gid !== undefined ) bagFull.delete( gid );
			else bagFull.clear();
			dropRetry.clear();
			ownerBagFull.clear();
		},
		/*
================
clear
================
		*/
		isRetired( gid: number ) {
			return retired.has( gid );
		},
		clear() {
			drops.clear();
			retired.clear();
			pending.clear();
			receipts.clear();
			dropRetry.clear();
			petRetry.clear();
			bagFull.clear();
			ownerBagFull.clear();
		}
	};
}
