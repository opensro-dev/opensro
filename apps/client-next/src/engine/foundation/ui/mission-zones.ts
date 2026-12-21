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

// World units per metre (the server's worldUnitsPerMetre), and metres
// per outdoor region on the map's axes (worldMapFrame's 192).
const UNITS_PER_METRE = 10;
const REGION_METRES = 192;
// The disc's fill and its rim (RGBA): the Enraged rings' red, light
// enough to keep the map readable under it.
const FILL_COLOR = [ 1, 0.3, 0.2, 0.22 ] as const;
const RIM_COLOR = [ 1, 0.45, 0.3, 0.85 ] as const;
// One scanline per pixel row up to this many rows a disc; a larger disc
// steps its rows so a zoomed map never floods the frame with quads.
const ROWS_MAX = 160;
// The rim's thickness in pixels.
const RIM_PX = 1;
// A hunting ground's tint (ARGB, as the guide's own tints): the discs'
// red at half alpha.
const GROUND_TINT = 0x80ff4d33;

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
places near it tints that ground's tiles (each ground once, however many
zones name it); any other zone, or every zone while the guide is not
in, is its disc. paths are the images the tints wait for.
================
*/
export function missionZoneOverlay(
	zones: readonly ServerMissionZone[],
	catalog: WorldMapGuideCatalog | undefined,
	frame: MissionZoneFrame,
	clip: UiRect
): { quads: UiQuad[]; paths: string[]; } {
	const grounds = new Set<number>();
	const discs: ServerMissionZone[] = [];
	for ( const zone of zones ) {
		const index = catalog ? guideGroundNear( catalog, zone.guide, ...zoneMetres( zone ) ) : -1;
		if ( index < 0 ) discs.push( zone );
		else grounds.add( index );
	}
	const tints = catalog ?
		[ ...grounds ].flatMap( index => guideOverlay( catalog, index, frame, clip, GROUND_TINT ).quads ) :
		[];
	return { quads: [ ...tints, ...missionZoneQuads( discs, frame, clip ) ], paths: tints.map( quad => quad.texture ) };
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
		quads.push( ...discQuads( cx, cy, rx, ry, clip ) );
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
function discQuads( cx: number, cy: number, rx: number, ry: number, clip: UiRect ): UiQuad[] {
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
			quads.push( solid( [ left, y, width, h ], RIM_COLOR ) );
			continue;
		}
		quads.push( solid( [ left, y, width, h ], FILL_COLOR ) );
		quads.push(
			solid( [ left, y, RIM_PX, h ], RIM_COLOR ),
			solid( [ left + width - RIM_PX, y, RIM_PX, h ], RIM_COLOR )
		);
	}
	return quads;
}
