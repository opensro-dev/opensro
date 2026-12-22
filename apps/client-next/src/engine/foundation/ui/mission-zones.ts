/*
===========================================================================

mission-zones.ts - the Server Mission zones on the world map

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). A
running event marks a hunting ground: the client tints its guide tiles
as the native "Display 6 lv. higher monsters" box does. A zone the
guide cannot place draws nothing; no custom disc is ever drawn (owner,
2026-12-22, #6662). The zone's radius stays on the wire for old tabs.
It owns no state: map-tools.ts owns the foot's switch, world-map.ts the
drawing order.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { ServerMissionState, ServerMissionZone } from "@/engine/contracts/server-mission";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { guideGroundNear, guideOverlay, type WorldMapGuideCatalog } from "@/engine/foundation/ui/worldmap-guide";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

// World units per metre (the server's worldUnitsPerMetre), and metres
// per outdoor region on the map's axes (worldMapFrame's 192).
const UNITS_PER_METRE = 10;
const REGION_METRES = 192;
// A hunting ground's tint by palette (ARGB, as the guide's own tints,
// half alpha). Red is an STR unique's (any zone's default), blue an
// "info" zone's (an INT unique), gold a "gold" zone's, the guide's own
// yellow (0x80e9c624, the level box's; the Treasure Rush; owner,
// 2026-12-22).
const ZONE_PALETTES = {
	red: 0x80ff4d33,
	blue: 0x803380ff,
	gold: 0x80e9c624
} as const;
// The guide's own monster icon, and the icon a marked zone's ground
// wears instead: the native unique icon (the target window's grade
// icon) or the native treasure box (the e050618 event item's), at
// MARKER_ICON_SIZE pixels, MARKER_ICON_GAP apart when two zones of one
// ground wear theirs.
const MONSTER_ICON = "Media/interface/worldmap/wmap_monster_icon.ddj";
const MARKER_ICONS = {
	unique: "Media/interface/targetwindow/tw_icon_unique.ddj",
	treasure: "Media/icon/item/etc/e050618_treasurebox.ddj"
} as const;
const MARKER_ICON_SIZE = 24;
const MARKER_ICON_GAP = 2;

/*
================
ZonePalette
================
*/
type ZonePalette = keyof typeof ZONE_PALETTES;

/*
================
ZoneGround

One ground to tint in one palette, and the marker it wears ("": the
guide's monster icon).
================
*/
interface ZoneGround {
	readonly index: number;
	readonly palette: ZonePalette;
	marker: ServerMissionZone["marker"];
}

/*
================
paletteOf
================
*/
function paletteOf( zone: ServerMissionZone ): ZonePalette {
	return zone.tone === "info" ? "blue" : zone.tone === "gold" ? "gold" : "red";
}

/*
================
MissionZoneFrame

What a ground's tint needs of worldMapFrame: the page's pixel size,
its world bounds in metres and its origin on screen.
================
*/
export interface MissionZoneFrame {
	readonly width: number;
	readonly height: number;
	readonly left: number;
	readonly right: number;
	readonly top: number;
	readonly bottom: number;
	readonly ox: number;
	readonly oy: number;
}

/*
================
missionZones

Every running event's zones, in the state's event order.
================
*/
export function missionZones( state: ServerMissionState | undefined ): readonly ServerMissionZone[] {
	if ( !state ) return [];
	return state.events.flatMap( event => event.status === "running" ? event.zones : [] );
}

/*
================
missionZoneCentre

Where the map snaps when the switch is ticked: the first zone's centre,
or null when there is none.
================
*/
export function missionZoneCentre( zones: readonly ServerMissionZone[] ): Pose | null {
	const zone = zones[0];
	return zone ? { regionId: zone.regionId, x: zone.x, y: 0, z: zone.z, angle: 0 } : null;
}

/*
================
missionZoneOverlay

Tint each known ground once per colour, its icon above every tint. A
zone without a matching ground, or while the guide is not in, draws
nothing.
================
*/
export function missionZoneOverlay(
	zones: readonly ServerMissionZone[],
	catalog: WorldMapGuideCatalog | undefined,
	frame: MissionZoneFrame,
	clip: UiRect
): { quads: UiQuad[]; paths: string[]; } {
	if ( !catalog ) return { quads: [], paths: [] };
	const grounds = new Map<string, ZoneGround>();
	for ( const zone of zones ) {
		const index = guideGroundNear( catalog, zone.guide, ...zoneMetres( zone ) );
		if ( index < 0 ) continue;
		const palette = paletteOf( zone ), key = index + ":" + palette;
		const ground = grounds.get( key ) ?? { index, palette, marker: "" };
		ground.marker ||= zone.marker;
		grounds.set( key, ground );
	}
	const { tiles, icons } = groundQuads( catalog, [ ...grounds.values() ], frame, clip );
	return {
		quads: [ ...tiles, ...icons ],
		paths: [ ...new Set( [ ...tiles, ...icons ].map( quad => quad.texture ) ) ]
	};
}

/*
================
groundQuads

Each ground's tinted tiles, and its icon: the guide's monster icon, or
a marked ground's marker icon, the second marked palette of one ground
beside the first.
================
*/
function groundQuads(
	catalog: WorldMapGuideCatalog,
	grounds: readonly ZoneGround[],
	frame: MissionZoneFrame,
	clip: UiRect
): { tiles: UiQuad[]; icons: UiQuad[]; } {
	const tiles: UiQuad[] = [], icons: UiQuad[] = [];
	const slots = new Map<number, number>();
	const monsterIcon = nativeImage( MONSTER_ICON );
	for ( const ground of grounds ) {
		const drawn = guideOverlay( catalog, ground.index, frame, clip, ZONE_PALETTES[ground.palette] );
		tiles.push( ...drawn.quads.filter( quad => quad.texture !== monsterIcon ) );
		if ( ground.marker === "" || !drawn.icon ) {
			icons.push( ...drawn.quads.filter( quad => quad.texture === monsterIcon ) );
			continue;
		}
		const slot = slots.get( ground.index ) ?? 0;
		slots.set( ground.index, slot + 1 );
		const [x, y] = drawn.icon;
		icons.push( zoneIcon( ground.marker, x + slot * (MARKER_ICON_SIZE + MARKER_ICON_GAP), y, clip ) );
	}
	return { tiles, icons };
}

/*
================
zoneIcon

One native marker above its tinted ground.
================
*/
function zoneIcon( marker: keyof typeof MARKER_ICONS, x: number, y: number, clip: UiRect ): UiQuad {
	return {
		texture: nativeImage( MARKER_ICONS[marker] ),
		rect: [ x, y, MARKER_ICON_SIZE, MARKER_ICON_SIZE ],
		uv: [ 0, 0, 1, 1 ],
		color: [ 1, 1, 1, 1 ],
		clip
	};
}

/*
================
zoneMetres

The zone's centre in metres on the map's axes.
================
*/
function zoneMetres( zone: ServerMissionZone ): [number, number] {
	return [
		(zone.regionId & 255) * REGION_METRES + zone.x / UNITS_PER_METRE,
		(zone.regionId >>> 8) * REGION_METRES + zone.z / UNITS_PER_METRE
	];
}
