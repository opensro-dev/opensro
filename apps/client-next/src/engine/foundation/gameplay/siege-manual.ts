/*
===========================================================================

siege-manual.ts - the barricade and camp manuals of a fortress war

The two siege manuals (TID 3/3/3/8, ITEM_FORT_MANUAL_BARRICADE and
ITEM_FORT_MANUAL_BATTLECAMP) never send on their own activation. The
v1.150 client (CIFInventory 5608B0, 560D76..5613B5) first judges the use
locally, refusing it through a 0xB5BD answer it dispatches to itself, then
stands a preview structure on every eligible site of the player's fortress
within the item's Range and arms the targeting cursor. Clicking a preview
sends the use (CIFInventory_ExecuteItemAction 696F8A, TID4 8) with
{u32 fortress, u32 zone}: the war participation record (8645E0) and the
preview's event zone record (entity +0x2B4, set at 560F24 / 561259).

This module owns the pure parts: the local judgement and site search, the
request tail, and the armed placement (which previews stand, which slot
they belong to). The worker places and removes the previews; the server's
siege summon check (action/siege_manual.go) stays authoritative.

===========================================================================
*/
import type { FortressMapZone, FortressStructureReference } from "./fortress-map";
import { fortressActive, type FortressState, localFortress } from "./fortress";
import { nativeDistanceSquared } from "@/engine/foundation/world/world-space";

export const SIEGE_MANUAL_BARRICADE = "ITEM_FORT_MANUAL_BARRICADE";
export const SIEGE_MANUAL_CAMP = "ITEM_FORT_MANUAL_BATTLECAMP";

// The local refusals' low bytes (0x18xx, item notice category 1).
export const SIEGE_REFUSAL_OUT_OF_RANGE = 0xd8; // 560FF1: no site in Range
export const SIEGE_REFUSAL_NO_WAR = 0xe2; // 560D6C: IsFortressWarRevivalActive false
export const SIEGE_REFUSAL_DEFENDER_CAMP = 0xe3; // 5610B8: a registered war guild
export const SIEGE_REFUSAL_NOT_HOLDER = 0xe4; // 5613AB: not the occupying guild

// 7E6470 / 7E67A0 subtract 5.0 (BC7420) from the item's Range before
// squaring it against the player-to-site distance.
const SITE_RANGE_MARGIN = 5;

// The eventzonedata types the loader files the two site lists by (7F4B15:
// BARRICADE into manager +0x4AC, 7F4B7F: HEADQUARTERS into +0x4B8).
const ZONE_BARRICADE = "BARRICADE";
const ZONE_HEADQUARTERS = "HEADQUARTERS";

// The previews are client objects (CEntityManager_AddEntity 560EF4) the
// server never names. Server identities stay below 0x03000000
// (domain/entity_identity.go), so the previews take a band far above.
const SIEGE_PREVIEW_GID_BASE = 0xf0000000;
const SIEGE_PREVIEW_GID_LIMIT = 0xffffffff;

export type SiegeManualKind = "barricade" | "camp";

/*
================
SiegeSite

One eligible site: its event zone, the structure its preview shows and
where it stands.
================
*/
export interface SiegeSite {
	readonly zone: number;
	readonly refObjId: number;
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/*
================
SiegeManualPlan

The local judgement: a refusal's low byte, or the fortress and the sites
whose previews stand.
================
*/
export type SiegeManualPlan =
	| { readonly refusal: number; }
	| { readonly fortress: number; readonly sites: readonly SiegeSite[]; };

/*
================
SiegeManualInput
================
*/
export interface SiegeManualInput {
	readonly kind: SiegeManualKind;
	readonly fortress: FortressState;
	// The local guild: its id (the registered war guild test) and name
	// (the occupying guild test).
	readonly guild?: { readonly id: number; readonly name: string; };
	readonly zones: readonly FortressMapZone[];
	readonly structures: ReadonlyMap<number, FortressStructureReference>;
	readonly pose: { readonly regionId: number; readonly x: number; readonly y: number; readonly z: number; };
	// The item's Range (itemdata +0x23C).
	readonly range: number;
}

/*
================
siegeManualKind

5608B0 tells the manuals apart by codename (560D97, 5610C2).
================
*/
export function siegeManualKind( codename: string | undefined ): SiegeManualKind | undefined {
	if ( codename === SIEGE_MANUAL_BARRICADE ) return "barricade";
	if ( codename === SIEGE_MANUAL_CAMP ) return "camp";
	return undefined;
}

/*
================
siegePreviewRef

The structure a site's preview shows. A barricade site shows its default
structure (561202); a camp site shows its default resolved to the camp it
becomes (560EB6 GlobalDataManager_ResolveRefObjIDVariant). INFERENCE: that
variant is the site's first upgrade target (HEADQUARTERS_00 becomes _01),
the one the server's camp manual raises.
================
*/
function siegePreviewRef(
	kind: SiegeManualKind,
	zone: FortressMapZone,
	structures: ReadonlyMap<number, FortressStructureReference>
): number | undefined {
	for ( const [id, row] of structures ) {
		if ( row.codeName !== zone.defaultStructure ) continue;
		return kind === "barricade" ? id : row.upgrades?.[0];
	}
	return undefined;
}

/*
================
siegeManualPlan

5608B0's judgement in its order: the war (0x18E2); the camp refused to a
registered war guild (0x18E3), the barricade to any guild but the
occupying one (0x18E4); then the sites of the manual's kind in the
player's fortress world, those no farther than Range less 5.0
(7E6470 / 7E67A0); none refuses 0x18D8.
================
*/
export function siegeManualPlan( input: SiegeManualInput ): SiegeManualPlan {
	const here = localFortress( input.fortress );
	if ( !here || !fortressActive( input.fortress ) ) return { refusal: SIEGE_REFUSAL_NO_WAR };
	if ( input.kind === "camp" ) {
		if ( input.guild && input.fortress.registered.includes( input.guild.id ) ) {
			return { refusal: SIEGE_REFUSAL_DEFENDER_CAMP };
		}
	} else {
		const holder = input.fortress.wars.find( war => war.id === here.id )?.name;
		if ( !input.guild || !holder || holder !== input.guild.name ) return { refusal: SIEGE_REFUSAL_NOT_HOLDER };
	}
	const type = input.kind === "barricade" ? ZONE_BARRICADE : ZONE_HEADQUARTERS;
	const reach = input.range - SITE_RANGE_MARGIN, sites: SiegeSite[] = [];
	for ( const zone of input.zones ) {
		if ( zone.type !== type || zone.world !== here.world ) continue;
		if ( nativeDistanceSquared( input.pose, zone ) > reach * reach ) continue;
		const refObjId = siegePreviewRef( input.kind, zone, input.structures );
		if ( !refObjId ) continue;
		sites.push( { zone: zone.id, refObjId, regionId: zone.regionId, x: zone.x, y: zone.y, z: zone.z } );
	}
	if ( !sites.length ) return { refusal: SIEGE_REFUSAL_OUT_OF_RANGE };
	return { fortress: here.id, sites };
}

/*
================
siegeManualTail

696FDB..696FFA: the u32 fortress, then the u32 zone, little-endian.
================
*/
export function siegeManualTail( fortress: number, zone: number ): Uint8Array {
	for ( const value of [ fortress, zone ] ) {
		if ( !Number.isInteger( value ) || value < 0 || value > 0xffffffff ) {
			throw Error( "Invalid siege manual target" );
		}
	}
	const tail = new Uint8Array( 8 ), view = new DataView( tail.buffer );
	view.setUint32( 0, fortress, true );
	view.setUint32( 4, zone, true );
	return tail;
}

/*
================
siegePreviewGid
================
*/
export function siegePreviewGid( zone: number ): number {
	const gid = SIEGE_PREVIEW_GID_BASE + zone;
	if ( !Number.isInteger( zone ) || zone < 0 || gid > SIEGE_PREVIEW_GID_LIMIT ) throw Error( "Invalid siege zone" );
	return gid;
}

/*
================
SiegePick

The use a clicked preview sends.
================
*/
export interface SiegePick {
	readonly slot: number;
	readonly fortress: number;
	readonly zone: number;
}

/*
================
createSiegePlacement

The armed manual and its standing previews. Arming replaces any earlier
arm; a pick or a disarm ends it. INFERENCE: the previews go when the
targeting the manual armed ends (696FFF resets the targeting cursor), on
the pick or on any cancel. Each call returns the preview gids the caller
must remove.
================
*/
export function createSiegePlacement() {
	let armed: { slot: number; refObjId: number; fortress: number; zones: Map<number, number>; } | null = null;
	/*
	================
	disarm
	================
	*/
	function disarm(): number[] {
		const gids = armed ? [ ...armed.zones.keys() ] : [];
		armed = null;
		return gids;
	}
	return {
		/*
		================
		arm

		Stands the plan's sites for the bag row; returns the previews of the
		earlier arm to remove.
		================
		*/
		arm( slot: number, refObjId: number, fortress: number, sites: readonly SiegeSite[] ): number[] {
			const gone = disarm();
			armed = {
				slot,
				refObjId,
				fortress,
				zones: new Map( sites.map( site => [ siegePreviewGid( site.zone ), site.zone ] ) )
			};
			return gone;
		},
		/*
		================
		pick

		A click on one of the standing previews: the use to send, or null
		for any other gid. The caller disarms after sending.
		================
		*/
		pick( gid: number ): SiegePick | null {
			const zone = armed?.zones.get( gid );
			if ( !armed || zone === undefined ) return null;
			return { slot: armed.slot, fortress: armed.fortress, zone };
		},
		disarm,
		/*
		================
		armed

		The armed bag row and its item, or null.
		================
		*/
		armed(): { readonly slot: number; readonly refObjId: number; } | null {
			return armed && { slot: armed.slot, refObjId: armed.refObjId };
		}
	};
}
