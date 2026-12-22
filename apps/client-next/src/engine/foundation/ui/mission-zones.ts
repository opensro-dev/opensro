/*
===========================================================================

mission-zones.ts - the Server Mission zones on the world map

Port-only, custom (server SRO_SERVER_MISSIONS; owner, 2026-12-21). A
running event marks a hunting ground or a search circle. The Enraged
Unique Hunt can omit the ground to show the search circle and the
Unique icon at the fixed block centre, hiding the actual spawn point.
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
// A zone's colours by palette: a hunting ground's tint (ARGB, as the
// guide's own tints, half alpha) and the disc's fill and rim (RGBA),
// light enough to keep the map readable under it. Red is the Enraged
// rings' (any zone's default), blue an "info" zone's (an INT unique),
// gold a "gold" zone's, the guide's own yellow (0x80e9c624, the level
// box's; the Treasure Rush; owner, 2026-12-22).
const ZONE_PALETTES = {
	red: { ground: 0x80ff4d33, fill: [ 1, 0.3, 0.2, 0.22 ], rim: [ 1, 0.45, 0.3, 0.85 ] },
	blue: { ground: 0x803380ff, fill: [ 0.2, 0.5, 1, 0.22 ], rim: [ 0.35, 0.65, 1, 0.85 ] },
	gold: { ground: 0x80e9c624, fill: [ 0.91, 0.78, 0.14, 0.22 ], rim: [ 1, 0.85, 0.3, 0.85 ] }
} as const;
// One scanline per pixel row up to this many rows a disc; a larger disc
// steps its rows so a zoomed map never floods the frame with quads.
const ROWS_MAX = 160;
// The rim's thickness in pixels.
const RIM_PX = 1;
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
const SINGLE_CENTRE = [ 0 ] as const;
const PAIR_CENTRES = [ -1, 1 ] as const;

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

Tint each known ground once per colour. Zones without a matching
ground draw a search disc. A Unique icon marks either the ground or
the centre of its disc. Icons always sit above the search areas.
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
		if ( index < 0 ) {
			discs.push( zone );
			continue;
		}
		const palette = paletteOf( zone ), key = index + ":" + palette;
		const ground = grounds.get( key ) ?? { index, palette, marker: "" };
		ground.marker ||= zone.marker;
		grounds.set( key, ground );
	}
	const { tiles, icons } = catalog ?
		groundQuads( catalog, [ ...grounds.values() ], frame, clip ) :
		{ tiles: [], icons: [] };
	const areas = missionZoneQuads( discs, frame, clip, icons );
	return {
		quads: [ ...tiles, ...areas, ...icons ],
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
		const drawn = guideOverlay( catalog, ground.index, frame, clip, ZONE_PALETTES[ground.palette].ground );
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

One native marker above the coloured search area.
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

/*
================
searchDiscs

One disc per Unique block. Two builds sharing it divide the same area
into a red and a blue half, regardless of which one arrived first.
================
*/
function searchDiscs( zones: readonly ServerMissionZone[] ) {
	type Disc = { zone: ServerMissionZone; split: boolean; };
	const blocks = new Map<string, Disc>(), discs: Disc[] = [];
	for ( const zone of zones ) {
		const key = zone.marker === "unique" ? [ zone.regionId, zone.x, zone.z, zone.radius ].join( ":" ) : "";
		const existing = key && blocks.get( key );
		if ( existing ) {
			existing.split ||= paletteOf( existing.zone ) !== paletteOf( zone );
			continue;
		}
		const disc = { zone, split: false };
		if ( key ) blocks.set( key, disc );
		discs.push( disc );
	}
	return discs;
}

/*
================
uniqueIcons

Keep both markers centred as a pair, even when clipped by the map edge.
================
*/
function uniqueIcons( icons: UiQuad[], cx: number, cy: number, split: boolean, clip: UiRect ) {
	const half = MARKER_ICON_SIZE / 2, spacing = (MARKER_ICON_SIZE + MARKER_ICON_GAP) / 2;
	for ( const side of split ? PAIR_CENTRES : SINGLE_CENTRE ) {
		const x = cx + side * spacing;
		if ( !overlaps( x, cy, half, half, clip ) ) continue;
		icons.push( zoneIcon( "unique", x - half, cy - half, clip ) );
	}
}

/*
================
missionZoneQuads

Each zone as a disc on the world page: one fill quad per pixel row (an
ellipse when the page's axes scale apart) with a rim quad at both ends,
and full rim rows at the top and the bottom. Collect visible Unique markers separately so they draw above every disc.
================
*/
export function missionZoneQuads(
	zones: readonly ServerMissionZone[],
	frame: MissionZoneFrame,
	clip: UiRect,
	icons: UiQuad[] = []
): UiQuad[] {
	const quads: UiQuad[] = [];
	const sx = frame.width / (frame.right - frame.left), sy = frame.height / (frame.top - frame.bottom);
	for ( const { zone, split } of searchDiscs( zones ) ) {
		const [x, z] = zoneMetres( zone );
		const cx = frame.ox + (x - frame.left) * sx, cy = frame.oy + (frame.top - z) * sy;
		const rx = zone.radius / UNITS_PER_METRE * sx, ry = zone.radius / UNITS_PER_METRE * sy;
		if ( !(rx >= 1 && ry >= 1) || !overlaps( cx, cy, rx, ry, clip ) ) continue;
		const colors = split ? ZONE_PALETTES.red : ZONE_PALETTES[paletteOf( zone )];
		quads.push( ...discQuads( cx, cy, rx, ry, { clip, colors, split } ) );
		if ( zone.marker === "unique" ) uniqueIcons( icons, cx, cy, split, clip );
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
	{ clip, colors, split }: { clip: UiRect; colors: DiscColors; split: boolean; }
): UiQuad[] {
	const quads: UiQuad[] = [];
	const right = split ? ZONE_PALETTES.blue : colors;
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
		const rim = y === top || y + step >= bottom;
		const first = split ? Math.round( cx ) - left : width;
		if ( first > 0 ) quads.push( solid( [ left, y, first, h ], rim ? colors.rim : colors.fill ) );
		if ( first < width ) {
			quads.push( solid( [ left + first, y, width - first, h ], rim ? right.rim : right.fill ) );
		}
		if ( rim ) continue;
		quads.push(
			solid( [ left, y, RIM_PX, h ], colors.rim ),
			solid( [ left + width - RIM_PX, y, RIM_PX, h ], right.rim )
		);
	}
	return quads;
}
