/*
===========================================================================

hud-readouts.ts - the underbar and minimap text readouts

Pure formatting for the HUD's numeric readouts: the experience percent and
the skill point count on the underbar (CIFUnderBar_OnUpdate 571F60), and
the minimap's coordinates, movement speed and arrow rotation.

===========================================================================
*/
import { movementGait } from "@/engine/foundation/gameplay/native-movement";
import { headingRadians } from "@/engine/foundation/math/angles";
import { featuresAt } from "@/engine/foundation/world/plane";
import { sectorX, sectorY } from "@/engine/foundation/world/world-space";

import type { Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";

// Port-only shortened skill point units (skillPointReadouts).
const SKILL_POINT_THOUSAND = 1e3;
const SKILL_POINT_MILLION = 1e6;
const SKILL_POINT_BILLION = 1e9;

/*
================
experienceReadout

CIFUnderBar::Update 571f60; float32 store precedes printf rounding.
================
*/
export function experienceReadout(
	experience: string,
	level: number,
	levels: ReadonlyMap<number, readonly [string, number]>
): string {
	const required = levels.get( level )?.[0];
	if ( !required ) return "";
	const percent = Math.min(
		Math.fround( 99.989997863769531 ),
		Math.fround( Number( BigInt( experience ) ) * 100 / Number( required ) )
	);
	return Math.max( 0, percent ).toFixed( 2 ) + " %";
}

/*
================
skillPointReadouts

CIFUnderBar_OnUpdate (571F60) prints the skill points with "%d" into
GDR_STATIC_SP, a 48-pixel static, which holds about eight digits. Beta
growth rates push the count past that, and the full number then ran over
the SP gauge. Port-only, not native: the HUD draws the first of these
that fits, so a count that fits is the native "%d" and a longer one is
shown in whole thousands, millions or billions (123456K) with no leading
digit lost. The last is drawn when none fits.
================
*/
export function skillPointReadouts( points: number ): readonly string[] {
	return [
		String( points ),
		Math.floor( points / SKILL_POINT_THOUSAND ) + "K",
		Math.floor( points / SKILL_POINT_MILLION ) + "M",
		Math.floor( points / SKILL_POINT_BILLION ) + "B"
	];
}

/*
================
minimapCoordinates

CIFMinimap's outdoor coordinate conversion truncates toward zero. Native
54B5FF blanks both fields in a dungeon. Port-only, not native: a cave shows
its own position in the same tenth-of-a-unit scale, measured from the
dungeon's origin, so the numbers are not world coordinates.
================
*/
export function minimapCoordinates( pose: Pick<Pose, "regionId" | "x" | "z"> ): readonly [string, string] {
	const sectors = featuresAt( pose.regionId ).minimapCoordinates;
	const x = (sectors ? (sectorX( pose.regionId ) * 3 - 0x195) << 6 : 0) - Math.trunc( pose.x / -10 ),
		y = (sectors ? (sectorY( pose.regionId ) * 3 - 0x114) << 6 : 0) - Math.trunc( pose.z / -10 );
	return [ "X:" + String( x ).padStart( 3, " " ), "Y:" + String( y ).padStart( 3, " " ) ];
}

/*
================
movementSpeedReadout

Port-only, not native: the speed channel (0x376F) the character moves at,
walk or run, and the mount's while it rides. Empty while the actor or its
speed is not known.
================
*/
export function movementSpeedReadout( entities: readonly EntityState[], localGid: number | undefined ): string {
	const local = entities.find( entity => entity.gid === localGid );
	const mover = local?.mountedOn ? entities.find( entity => entity.gid === local.mountedOn ) : local;
	const speed = movementGait( mover?.movementMode ) === "walk" ? mover?.walkSpeed : mover?.runSpeed;
	return speed === undefined ? "" : "Speed " + Math.round( speed );
}

/*
================
minimapAreaName

In a dungeon the area-name control (+0x418, setter +0xB0 in
CIFMinimap_SyncLocalPlayerPosition 54B430) shows the current room's
name: CObj_GetDungeonRoomName (865690) feeds the room index
(CRTDunBlock_GetRoomIndex ACFB60) into the dungeon's room-name vector
and the symbol resolves through the text tables. When the getter
returns null (no dungeon, or room index -1) the native control is
never written, so the port keeps the last name shown. Outdoors the
zone name for the region is shown, as before.
================
*/
export function minimapAreaName( input: {
	dungeon: boolean;
	roomLabel?: string;
	outdoorName: string;
	zones: Readonly<Record<string, string>>;
	strings: Readonly<Record<string, string>>;
	lastRoomName: string;
} ): string {
	if ( !input.dungeon ) return input.outdoorName;
	if ( input.roomLabel === undefined ) return input.lastRoomName;
	return input.zones[input.roomLabel] ?? input.strings[input.roomLabel] ?? input.lastRoomName;
}

/*
================
minimapRotation

The authored arrow points right (+X). Map +Z projects upward, while UI
quad rotation is clockwise in screen coordinates. Wire zero already faces
+X; model yaw's pi/2 offset must not be added to this sprite.
================
*/
export function minimapRotation( angle: number ): number {
	return -headingRadians( angle );
}
