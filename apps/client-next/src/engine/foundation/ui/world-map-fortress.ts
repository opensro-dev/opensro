/*
===========================================================================

world-map-fortress.ts - the world map's fortress pages: markers and tooltips

CIFWorldMap draws a fortress page's structures over the page art
(CIFWorldMap_RefreshFortressOverlays, client 57E250, for pages from 1000
up) and names the hovered place in the helper bubble
(CIFWorldMap_ShowLocationTooltip, client 5771C0). Two places take that
tooltip (CIFWorldMap_OnMouseMessage, client 57FCD8 and 57FDDB): an
overview icon that opens a fortress page names the fortress, and a
structure marker on a fortress page names the structure. The markers are
the battle aide's map rule (fortress-map.ts fortressMarker); this module
adds the page's marker list and the tooltip's lines. Pure presentation:
the HUD draws them (runtime/ui/hud/world-map.ts).

===========================================================================
*/
import { type FortressRow, type FortressState } from "@/engine/foundation/gameplay/fortress";
import {
	type FortressMapCatalog,
	type FortressMapZone,
	type FortressZoneRecord,
	fortressMapStatus,
	fortressMarker,
	fortressUpgradeTarget
} from "@/engine/foundation/gameplay/fortress-map";
import { fortressWarFormat } from "./fortress-war-apply";
import type { worldMapFrame } from "./world-map";

// Client 57E287 builds the overlay only on a page id of 1000 (0x3E8) or
// more; client 57FBF4 names a fortress for an overview icon whose page is
// above it.
const FORTRESS_PAGE_FIRST = 1000;

// A region's side in map units (1920 local units / 10), as world-map.ts.
const MAP_REGION_UNITS = 192;

// Client 577D4B / 5776EC: the zone type whose tooltip is the guild's.
const ZONE_HEADQUARTERS = "HEADQUARTERS";

// Client 577C9F: the upgrade time's minutes split into hours and minutes.
const MINUTES_PER_HOUR = 60;

/*
================
FortressOverlayMarker
================
*/
export interface FortressOverlayMarker {
	readonly zone: FortressMapZone;
	readonly image: string;
	readonly size: number;
}

/*
================
fortressPageWorld

The world codename a fortress page shows (worldmap_mapinfo, as the battle
aide's catalog publishes it), undefined for any other page.
================
*/
export function fortressPageWorld( catalog: FortressMapCatalog | null | undefined, page: number ): string | undefined {
	if ( page < FORTRESS_PAGE_FIRST ) return undefined;
	return catalog?.pages.find( row => row.id === page )?.world;
}

/*
================
fortressOverlay

Client 57E250 walks the page's event zones: a BARRICADE zone gets the gate
marker, any other zone its standing structure's icon by hit points, and a
zone with no structure nothing (fortressMarker).
================
*/
export function fortressOverlay(
	catalog: FortressMapCatalog,
	world: string,
	records: readonly FortressZoneRecord[]
): FortressOverlayMarker[] {
	const markers: FortressOverlayMarker[] = [];
	for ( const zone of catalog.zones ) {
		if ( zone.world !== world ) continue;
		const marker = fortressMarker( catalog, zone, records.find( row => row.zone === zone.id ) );
		if ( marker ) markers.push( { zone, ...marker } );
	}
	return markers;
}

/*
================
fortressOfPage

The fortress a fortress page belongs to: client 5772C2 reads the page's
worldmap_mapinfo world and 57735F resolves it to its siegefortress row,
here through the gameworlddata row that names both.
================
*/
export function fortressOfPage(
	catalog: FortressMapCatalog | null | undefined,
	state: FortressState | undefined,
	page: number
): FortressRow | undefined {
	const world = fortressPageWorld( catalog, page );
	if ( !world || !state ) return undefined;
	const code = state.worlds.find( row => row.world === world )?.code;
	return code === undefined ? undefined : state.fortresses.find( row => row.code === code );
}

/*
================
fortressLocationTooltip

Client 577371-5774C9: the fortress's name with its scale in parentheses
("(%s)", client BD9B44), then "%s : %s" of the occupying guild, or of
UIIT_STT_NONE while nobody holds it. The later client (v1.696, #3917)
adds the holder's About text under it (UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE,
"About Guild: %s"); a guild that wrote none shows no line.
================
*/
export function fortressLocationTooltip(
	fortress: FortressRow,
	state: FortressState,
	lookup: ( key: string ) => string
): string[] {
	const scale = fortress.scale ? "UIIT_STT_FORT_SCALE_SMALL" : "UIIT_STT_FORT_SCALE_BIG";
	const war = state.wars.find( row => row.id === fortress.id );
	const guild = war?.name ?? "";
	const lines = [
		lookup( fortress.nameStrId ?? fortress.code ) + "(" + lookup( scale ) + ")",
		lookup( "UIIT_STT_FORT_OFFICAL_OCCUPYGUILD" ) + " : " + (guild || lookup( "UIIT_STT_NONE" ))
	];
	if ( war?.introduce ) {
		lines.push( fortressWarFormat( lookup( "UIIT_STT_MAP_FORTRESS_GUILD_INTRODUCE" ), [ war.introduce ] ) );
	}
	return lines;
}

/*
================
FortressZoneViewer

Who hovers: holder is the map's +0x7DA flag (the world map's client
580222, the battle aide's client 65ED4F, both set when the local guild
occupies the fortress); upgrade is the +0x7D9 flag only the battle
aide's map sets (client 65ED56); guild is the local guild's name;
feature resolves a default skill to its name and description keys.
================
*/
export interface FortressZoneViewer {
	readonly holder: boolean;
	readonly upgrade: boolean;
	readonly guild: string;
	readonly feature: ( skill: number ) => { readonly name: string; readonly text: string; } | undefined;
}

/*
================
fortressZoneTooltip

Client 577635-577EC7 for a structure marker, or null where it shows
nothing (no record or no structure, client 5775BA). A blank row is "".

Everyone else sees the name; at the headquarters the local guild's own
camp adds its guild, defence and hit points (client 577D4B-577E77). The
holder sees the name (with UIIT_STT_FORT_BATTLEAIDE_UPGRADE_MAX at the
top rank), and outside the headquarters its condition, rank, hit points,
defence and default skill (client 577727-5779F5), then under the +0x7D9
flag the next level's terms (fortressNextLevel).

Inference: the feature's second line (record +0x5C, shown without a text
lookup) is the default skill's description text; the record copies it
from the skill when the structure stands.
================
*/
export function fortressZoneTooltip(
	catalog: FortressMapCatalog,
	zone: FortressMapZone,
	record: FortressZoneRecord | undefined,
	viewer: FortressZoneViewer,
	lookup: ( key: string ) => string
): string[] | null {
	const status = fortressMapStatus( catalog, record );
	if ( !record || !status ) return null;
	const headquarters = zone.type === ZONE_HEADQUARTERS;
	const durability = lookup( "PARAM_DUR" ) + " : " + status.hp + "/" + status.maxHp;
	const defence = lookup( "UIIT_STT_FORT_BATTLEAIDE_DEFENSE" ) + " : " + status.defence;
	if ( !viewer.holder ) {
		const lines = [ lookup( status.name ) ];
		if ( !headquarters || !viewer.guild || record.guild !== viewer.guild ) return lines;
		return [
			...lines,
			"",
			lookup( "UIIT_STT_FORT_HEADQUARTERS_GUILD" ) + " : " + record.guild,
			defence,
			durability
		];
	}
	const name = lookup( status.name ) + (status.topRank ? lookup( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_MAX" ) : "");
	if ( headquarters ) return [ name ];
	const lines = [
		name,
		"",
		lookup( "UIIT_MSG_GUILD_CONDITION" ) + " : " + (status.state ? lookup( status.state ) : ""),
		lookup( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE" ) + " : " +
		fortressWarFormat( lookup( "UIIT_STT_RANK" ), [ status.rank ] ),
		durability,
		defence,
		""
	];
	const feature = status.feature ? viewer.feature( status.feature ) : undefined;
	const featureName = feature ? lookup( feature.name ) : "", featureText = feature ? lookup( feature.text ) : "";
	// Client 5779E9: both strings must be non-empty.
	if ( featureName && featureText ) {
		lines.push( lookup( "UIIT_STT_FORT_BATTLEAIDE_FEATURE" ), featureName, "", featureText );
	}
	if ( viewer.upgrade ) lines.push( ...fortressNextLevel( catalog, record, lookup ) );
	return lines;
}

/*
================
fortressNextLevel

Client 577A6F-577D11: the terms of the structure's next upgrade, none at
the top rank (upgrade target 0, client 577A8F). The required level is
the target's (+0xD8, client 577B2B); the gold and guild points are the
standing structure's (+0x264 / +0x268, client 577B72 / 577C01) and the
time the record's minutes (+0x1C, client 577C90), each skipped at 0. The
time follows a blank row and is formatted "hours, minutes" by its text.

Client 577B09 draws the heading with the bubble's leading widget; the
port's tooltip is text lines, so it is a plain line.
================
*/
function fortressNextLevel(
	catalog: FortressMapCatalog,
	record: FortressZoneRecord,
	lookup: ( key: string ) => string
): string[] {
	const target = fortressUpgradeTarget( catalog, record.ref );
	const structure = catalog.structures.get( record.ref );
	if ( target === 0 || !structure ) return [];
	const lines = [
		lookup( "PARAM_CONDITION_OF_NEXT_LEVEL" ),
		lookup( "PARAM_REQ_LV" ) + " " + (catalog.structures.get( target )?.requiredLevel ?? 0)
	];
	if ( structure.upgradeGold ) {
		lines.push(
			lookup( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_GOLD" ) + " " + structure.upgradeGold + " " +
				lookup( "UIIT_STT_GOLD" )
		);
	}
	if ( structure.upgradeGuildPoints ) {
		lines.push(
			lookup( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_GP" ) + " " + structure.upgradeGuildPoints + " " +
				lookup( "UIIT_STT_GUILD_POINT_GP" )
		);
	}
	if ( record.minutes ) {
		const hours = Math.trunc( record.minutes / MINUTES_PER_HOUR ), minutes = record.minutes % MINUTES_PER_HOUR;
		lines.push( "", fortressWarFormat( lookup( "UIIT_STT_FORT_BATTLEAIDE_UPGRADE_TIME" ), [ hours, minutes ] ) );
	}
	return lines;
}

/*
================
fortressAideHolder

The battle aide map's guild match (client 65EC4C-65ED56): the map's
fortress's occupying guild name, "" with none (client 7E22CC), compared
exactly with the local guild's name. Both flags of FortressZoneViewer
follow it. Inference: a guildless player's name is "", so on an unheld
fortress it matches, as the exact compare does.
================
*/
export function fortressAideHolder(
	catalog: FortressMapCatalog,
	state: FortressState | undefined,
	page: number,
	guild: string
): boolean {
	const fortress = fortressOfPage( catalog, state, page );
	return (state?.wars.find( row => row.id === fortress?.id )?.name ?? "") === guild;
}

/*
================
fortressMarkerAt

A zone's marker centre in the view: the page projection CIFWorldMap uses
for every overlay (57BE10 offsets the region-local position by the
page's origin and scales it to the drawn size).
================
*/
export function fortressMarkerAt(
	zone: FortressMapZone,
	frame: Pick<
		ReturnType<typeof worldMapFrame>,
		"ox" | "oy" | "left" | "right" | "top" | "bottom" | "width" | "height"
	>
): readonly [number, number] {
	const u = (zone.regionId & 255) * MAP_REGION_UNITS + zone.x / 10,
		v = (zone.regionId >>> 8) * MAP_REGION_UNITS + zone.z / 10;
	return [
		frame.ox + (u - frame.left) / (frame.right - frame.left) * frame.width,
		frame.oy + (frame.top - v) / (frame.top - frame.bottom) * frame.height
	];
}
