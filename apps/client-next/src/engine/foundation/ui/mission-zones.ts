/*
===========================================================================

mission-zones.ts - the Server Mission zones on the world map

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). A
running event may mark circles on the world map (ServerMissionZone): the
Enraged Unique Hunt draws one loose circle per living unique, so players
know where to hunt without being handed the point. This module reads the
zones off the mission state and lays each one out as a tinted disc with
a brighter rim on the world page, from the page's frame (worldMapFrame).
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
// The disc's fill and its rim (RGBA), light enough to keep the map
// readable under it: the Enraged rings' red, or blue for an "info" zone
// (an INT unique; owner, 2026-12-22).
const RED_DISC = { fill: [ 1, 0.3, 0.2, 0.22 ], rim: [ 1, 0.45, 0.3, 0.85 ] } as const;
const BLUE_DISC = { fill: [ 0.2, 0.5, 1, 0.22 ], rim: [ 0.35, 0.65, 1, 0.85 ] } as const;
// One scanline per pixel row up to this many rows a disc; a larger disc
// steps its rows so a zoomed map never floods the frame with quads.
const ROWS_MAX = 160;
// The rim's thickness in pixels.
const RIM_PX = 1;
// A hunting ground's tint (ARGB, as the guide's own tints): the discs'
// red, or blue, at half alpha.
const RED_GROUND = 0x80ff4d33;
const BLUE_GROUND = 0x803380ff;
// The guide's own monster icon, and the native unique icon (the target
// window's grade icon) a "unique" zone's ground wears instead, at
// UNIQUE_ICON_SIZE pixels, UNIQUE_ICON_GAP apart when two builds share a
// ground.
const MONSTER_ICON = "Media/interface/worldmap/wmap_monster_icon.ddj";
const UNIQUE_ICON = "Media/interface/targetwindow/tw_icon_unique.ddj";
const UNIQUE_ICON_SIZE = 24;
const UNIQUE_ICON_GAP = 2;

/*
================
DiscColors
================
*/
interface DiscColors {
	readonly fill: readonly [number, number, number, number];
	readonly rim: readonly [number, number, number, number];
}

/*
================
ZoneGround

One ground to tint in one colour, and whether it wears the unique icon.
================
*/
interface ZoneGround {
	readonly index: number;
	readonly blue: boolean;
	unique: boolean;
}

/*
================
MissionZoneFrame

What a disc needs of worldMapFrame: the page's pixel size, its world
bounds in metres and its origin on screen.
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

The zones on the world page: a zone naming a hunting ground the guide
places near it tints that ground's tiles in the zone's colour (each
ground once per colour, however many zones name it), a "unique" zone's
ground with the unique icon in place of the guide's. A "unique" zone
keeps its disc over the tint: the unique may stand off its ground's
tiles, never outside its disc. Any other zone is its disc only without a
ground, or while the guide is not in. The icons lie on top; paths are
the images the tints and the icons wait for.
================
*/
export function missionZoneOverlay(
	zones: readonly ServerMissionZone[],
	catalog: WorldMapGuideCatalog | undefined,
	frame: MissionZoneFrame,
	clip: UiRect
): { quads: UiQuad[]; paths: string[]; } {
	const grounds = new Map<string, ZoneGround>();
	const discs: ServerMissionZone[] = [];
	for ( const zone of zones ) {
		const index = catalog ? guideGroundNear( catalog, zone.guide, ...zoneMetres( zone ) ) : -1;
		if ( index < 0 || zone.marker === "unique" ) discs.push( zone );
		if ( index < 0 ) continue;
		const blue = zone.tone === "info", key = index + (blue ? ":blue" : ":red");
		const ground = grounds.get( key ) ?? { index, blue, unique: false };
		ground.unique ||= zone.marker === "unique";
		grounds.set( key, ground );
	}
	const { tiles, icons } = catalog ?
		groundQuads( catalog, [ ...grounds.values() ], frame, clip ) :
		{ tiles: [], icons: [] };
	return {
		quads: [ ...tiles, ...missionZoneQuads( discs, frame, clip ), ...icons ],
		paths: [ ...tiles, ...icons ].map( quad => quad.texture )
	};
}

/*
================
groundQuads

Each ground's tinted tiles, and its icon: the guide's monster icon, or
for a unique ground the unique icon, the second unique of one ground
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
		const drawn = guideOverlay( catalog, ground.index, frame, clip, ground.blue ? BLUE_GROUND : RED_GROUND );
		tiles.push( ...drawn.quads.filter( quad => quad.texture !== monsterIcon ) );
		if ( !ground.unique || !drawn.icon ) {
			icons.push( ...drawn.quads.filter( quad => quad.texture === monsterIcon ) );
			continue;
		}
		const slot = slots.get( ground.index ) ?? 0;
		slots.set( ground.index, slot + 1 );
		const [x, y] = drawn.icon;
		icons.push( {
			texture: nativeImage( UNIQUE_ICON ),
			rect: [ x + slot * (UNIQUE_ICON_SIZE + UNIQUE_ICON_GAP), y, UNIQUE_ICON_SIZE, UNIQUE_ICON_SIZE ],
			uv: [ 0, 0, 1, 1 ],
			color: [ 1, 1, 1, 1 ],
			clip
		} );
	}
	return { tiles, icons };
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

/*
================
missionZoneQuads

Each zone as a disc on the world page: one fill quad per pixel row (an
ellipse when the page's axes scale apart) with a rim quad at both ends,
and full rim rows at the top and the bottom. Untextured quads (texture
"") are solid colour.
================
*/
export function missionZoneQuads(
	zones: readonly ServerMissionZone[],
	frame: MissionZoneFrame,
	clip: UiRect
): UiQuad[] {
	const quads: UiQuad[] = [];
	const sx = frame.width / (frame.right - frame.left), sy = frame.height / (frame.top - frame.bottom);
	for ( const zone of zones ) {
		const cx = frame.ox + ((zone.regionId & 255) * REGION_METRES + zone.x / UNITS_PER_METRE - frame.left) * sx,
			cy = frame.oy + (frame.top - ((zone.regionId >>> 8) * REGION_METRES + zone.z / UNITS_PER_METRE)) * sy;
		const rx = zone.radius / UNITS_PER_METRE * sx, ry = zone.radius / UNITS_PER_METRE * sy;
		if ( !(rx >= 1 && ry >= 1) || !overlaps( cx, cy, rx, ry, clip ) ) continue;
		quads.push( ...discQuads( cx, cy, rx, ry, { clip, colors: zone.tone === "info" ? BLUE_DISC : RED_DISC } ) );
	}
	return quads;
}

/*
================
overlaps

Whether the disc's box meets the clip: a disc off the view costs no quad.
================
*/
function overlaps( cx: number, cy: number, rx: number, ry: number, clip: UiRect ): boolean {
	return cx + rx >= clip[0] && cx - rx <= clip[0] + clip[2] && cy + ry >= clip[1] && cy - ry <= clip[1] + clip[3];
}

/*
================
discQuads
================
*/
function discQuads(
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	{ clip, colors }: { clip: UiRect; colors: DiscColors; }
): UiQuad[] {
	const quads: UiQuad[] = [];
	const top = Math.round( cy - ry ), bottom = Math.round( cy + ry );
	const step = Math.max( 1, Math.ceil( (bottom - top) / ROWS_MAX ) );
	const solid = ( rect: UiRect, color: readonly [number, number, number, number] ): UiQuad => ({
		texture: "",
		rect,
		uv: [ 0, 0, 1, 1 ],
		color,
		clip
	});
	for ( let y = top; y < bottom; y += step ) {
		const dy = (y + step / 2 - cy) / ry;
		const half = rx * Math.sqrt( Math.max( 0, 1 - dy * dy ) );
		const left = Math.round( cx - half ), width = Math.round( cx + half ) - left;
		if ( width <= 0 ) continue;
		const h = Math.min( step, bottom - y );
		if ( y === top || y + step >= bottom ) {
			quads.push( solid( [ left, y, width, h ], colors.rim ) );
			continue;
		}
		quads.push( solid( [ left, y, width, h ], colors.fill ) );
		quads.push(
			solid( [ left, y, RIM_PX, h ], colors.rim ),
			solid( [ left + width - RIM_PX, y, RIM_PX, h ], colors.rim )
		);
	}
	return quads;
}
