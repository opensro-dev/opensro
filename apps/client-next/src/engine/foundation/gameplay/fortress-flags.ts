/*
===========================================================================

fortress-flags.ts - the fortress crest banners and the crest each one wears

Client_SpawnWorldEnvironmentObjects (client 7D5360) adds every
force_addobject.txt row to the world as a dynamic object under the key
((type * 2 | union) << 23) | fortressId (client 7F5478..7F5494). The crest
manager's refresh (client 4B89F0) re-skins the objects whose key has a
zero top byte (type 0, the crest holders) and the fortress id the refresh
names, with the holder guild's crest, or the holder union's crest when the
key has the union bit (0x800000). Refreshes come from the 0x3887 fortress
list and conquest (client 76CA79, 76D469 -> 688EE0) and from a guild's
crest change (client 833F0F); a zero revision clears the cloth.

When an object is added (its cell loads), client 4B9800 skins it at once
from the crest cache, but it tests the union bit as key & 0x8000 (client
4B9953) instead of 0x800000: a union banner that loads after the last
refresh stays bare until the next one. fortressFlagCrest keeps that.

Everything here is a pure function of the placement rows (the NPC
manifest's fortress-flag row, fortressFlagRoster.mjs) and the gameplay
state; runtime/characters/fortress-flags.ts draws them.

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { FortressCrests } from "@/engine/foundation/gameplay/fortress";
import type { SocialState } from "@/engine/foundation/gameplay/social";
import { guildCrestFiles } from "@/engine/foundation/ui/guild-crest";

// The record type (column 9): 0 is a fortress crest holder (top key byte
// 0); any other type is an event-zone object (kind 1, 4B9800), never
// skinned.
export const FORTRESS_FLAG_CREST_HOLDER = 0;
// Column 10: 1 wears the union crest (key bit 0x800000).
export const FORTRESS_FLAG_UNION = 1;
// The BMT material the crest replaces: material 0 of fortress_flag.bmt, the
// banner cloth (CCompoundObj_vf104 client A962A0 -> AAB280 key 0). The
// character exporter names a primitive after its material.
export const FORTRESS_FLAG_CLOTH = "fortress_flag";

const REGION_ID_MAX = 0x7fff;

/*
================
FortressFlagPlacement

One force_addobject.txt row: region, local position, yaw (radians), type,
union column and the fortress codename.
================
*/
export interface FortressFlagPlacement {
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	readonly yaw: number;
	readonly type: number;
	readonly union: number;
	readonly fortress: string;
}

/*
================
FortressFlagRefresh

The crest identity a refresh applies to a banner: its fortress war's
crests and the crest changes since. The list and a conquest replace the
war's crests object and a crest change replaces the updates list, so a
refresh is a change of either reference (sameFortressFlagRefresh).
================
*/
export interface FortressFlagRefresh {
	readonly crests: FortressCrests;
	readonly updates: SocialState["crestUpdates"];
}

/*
================
decodeFortressFlagPlacements

Validate the manifest row's placements; anything malformed rejects the row.
================
*/
export function decodeFortressFlagPlacements( raw: unknown ): FortressFlagPlacement[] {
	if ( !Array.isArray( raw ) ) throw new Error( "Invalid fortress flag placements" );
	return raw.map( row => {
		const r = row as Record<string, unknown>;
		const numbers = [ r.regionId, r.x, r.y, r.z, r.yaw, r.type, r.union ];
		if (
			!numbers.every( value => typeof value === "number" && Number.isFinite( value ) ) ||
			!Number.isInteger( r.regionId ) || (r.regionId as number) < 0 || (r.regionId as number) > REGION_ID_MAX ||
			typeof r.fortress !== "string" || !r.fortress
		) throw new Error( "Invalid fortress flag placement" );
		return {
			regionId: r.regionId as number,
			x: r.x as number,
			y: r.y as number,
			z: r.z as number,
			yaw: r.yaw as number,
			type: r.type as number,
			union: r.union as number,
			fortress: r.fortress as string
		};
	} );
}

/*
================
fortressFlagRefresh

The refresh current for this banner, or undefined while its fortress has
no war row with crests.
================
*/
export function fortressFlagRefresh(
	placement: FortressFlagPlacement,
	game: GameplayState | null
): FortressFlagRefresh | undefined {
	const fortress = game?.fortress, id = fortress?.fortresses.find( row => row.code === placement.fortress )?.id;
	const crests = id === undefined ? undefined : fortress?.wars.find( war => war.id === id )?.crests;
	return crests && { crests, updates: game?.social?.crestUpdates };
}

/*
================
sameFortressFlagRefresh
================
*/
export function sameFortressFlagRefresh( a: FortressFlagRefresh | undefined, b: FortressFlagRefresh | undefined ) {
	return a?.crests === b?.crests && a?.updates === b?.updates;
}

/*
================
fortressFlagCrest

The crest file the banner's cloth shows, or undefined for its own texture.
addedWith is the refresh current when the banner was added: a union banner
shows nothing until a later refresh (the 4B9953 selector, file banner).
================
*/
export function fortressFlagCrest(
	placement: FortressFlagPlacement,
	game: GameplayState | null,
	prefix: number,
	addedWith: FortressFlagRefresh | undefined
): string | undefined {
	if ( placement.type !== FORTRESS_FLAG_CREST_HOLDER ) return undefined;
	const refresh = fortressFlagRefresh( placement, game );
	if ( !refresh ) return undefined;
	const { crests, updates = [] } = refresh;
	if ( placement.union === FORTRESS_FLAG_UNION ) {
		if ( sameFortressFlagRefresh( refresh, addedWith ) ) return undefined;
		const patch = updates.find( row => row.allianceId === crests.allianceId && row.allianceCrest !== undefined );
		return guildCrestFiles( prefix, 0, [ 0, crests.allianceId, patch?.allianceCrest ?? crests.allianceCrest ] )[0]
			?.file;
	}
	const patch = updates.find( row => row.guildId === crests.guildId && row.crest !== undefined );
	return guildCrestFiles( prefix, crests.guildId, [ patch?.crest ?? crests.guildCrest, 0, 0 ] )[0]?.file;
}
