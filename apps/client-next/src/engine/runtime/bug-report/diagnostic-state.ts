/*
===========================================================================

diagnostic-state.ts - state.json row shaping for bug reports

Owns the compact rows a report carries for actors (#2997), owned COS
(#4222), how nearby entities move and the effects on the target. Separated from bug-report.ts so the
reporter's composition stays under the source-size limit: these shapes are
one responsibility (what state.json names) and the reporter is another
(when and how it files).

===========================================================================
*/
import type { GameplayState } from "@/engine/contracts/gameplay";
import { planarDistanceSquared, type RegionXZ } from "@/engine/foundation/world/world-space";

/*
================
DiagnosticState
================
*/
export interface DiagnosticState {
	readonly session: import("@/engine/contracts/session").SessionState | null;
	readonly gameplay: import("@/engine/contracts/gameplay").GameplayState | null;
	readonly target: import("@/engine/contracts/world").EntityState | undefined;
	readonly entities: number;
	// A thunk, not a list: state() runs on every HUD assembly (refusal) and
	// each timeline sample, and only a composed report needs the sorted poses.
	readonly actors: () => readonly DiagnosticActor[];
	// A thunk too: diagnosticMovers' flat rows.
	readonly movers: () => readonly number[];
	// And this one: diagnosticTargetEffects' flat rows.
	readonly targetEffects: () => readonly number[];
}

/*
================
DiagnosticCompanion

One owned COS as state.json carries it for pet/combat reports (#4222):
compact rows that survive the per-field size omit of fat cosRecords
(inventories). assistTarget is the GID the owner last ordered this
attack pet onto.
================
*/
export interface DiagnosticCompanion {
	readonly gid: number;
	readonly band: number;
	readonly hp: number;
	readonly status: number;
	readonly dead: boolean;
	readonly commandMode?: number;
	readonly assistTarget?: number;
}

/*
================
DiagnosticActor

One presented actor as state.json carries it: gid, kind, name and the
pose the client drew, so a pose complaint (a ground item or a pet
reported sunk, #2997) can be checked against the surface at its own XZ
instead of parked for want of a capture. Staff diagnostics only: the
shared archive (archive.ts) selects its state.json fields by name and
never selects actors, so names stay out of it.
================
*/
export interface DiagnosticActor {
	readonly gid: number;
	readonly kind: string;
	readonly name: string;
	readonly region: string;
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

// How many actor poses one report carries, nearest the local player
// first: the actors a pose complaint is about stand next to the
// reporter, and the bound keeps state.json small next to the replay.
const MAX_DIAGNOSTIC_ACTORS = 512;

// How many movement rows one report carries, nearest first, and the
// numbers in each. The uploaded copy has a small budget.
export const MAX_DIAGNOSTIC_MOVERS = 32;
export const DIAGNOSTIC_MOVER_FIELDS = 17;
// A column the entity has no value for.
const MOVER_UNKNOWN = -1;

// How many effects of the target one report carries, newest kept, and the
// numbers in each.
export const MAX_DIAGNOSTIC_TARGET_EFFECTS = 32;
export const DIAGNOSTIC_TARGET_EFFECT_FIELDS = 9;
// A time the effect has no value for.
const TARGET_EFFECT_UNKNOWN = -1;

/*
================
nearestFirst

The entities by distance from the local pose, across region borders; as
given without one.
================
*/
function nearestFirst(
	entities: readonly import("@/engine/contracts/world").EntityState[],
	local: RegionXZ | null | undefined
) {
	const ordered = [ ...entities ];
	if ( local ) {
		ordered.sort( ( a, b ) => planarDistanceSquared( local, a ) - planarDistanceSquared( local, b ) );
	}
	return ordered;
}

/*
================
diagnosticMovers

How the nearest entities with a speed move, as flat rows of
DIAGNOSTIC_MOVER_FIELDS numbers: [gid, refObjId, mountedOn, movementMode,
walkSpeed, runSpeed, moving, poseAtMs, regionId, x, y, z, toRegionId, toX,
toZ, durationMs, startedAtMs]. Without them a report of another player
drifting cannot be explained: the network journal holds no payload and the
speed journal only the local player. Numbers alone, so the uploaded copy
carries them without a name.
================
*/
export function diagnosticMovers(
	entities: readonly import("@/engine/contracts/world").EntityState[],
	local: RegionXZ | null | undefined
): number[] {
	const movers = entities.filter( entity => entity.walkSpeed !== undefined || entity.runSpeed !== undefined );
	return nearestFirst( movers, local ).slice( 0, MAX_DIAGNOSTIC_MOVERS ).flatMap( entity => {
		const path = entity.movementPath;
		return [
			entity.gid,
			entity.refObjId,
			entity.mountedOn ?? 0,
			entity.movementMode ?? MOVER_UNKNOWN,
			entity.walkSpeed ?? MOVER_UNKNOWN,
			entity.runSpeed ?? MOVER_UNKNOWN,
			entity.moving ? 1 : 0,
			entity.poseAtMs ?? MOVER_UNKNOWN,
			entity.regionId,
			+entity.x.toFixed( 1 ),
			+entity.y.toFixed( 1 ),
			+entity.z.toFixed( 1 ),
			path?.to.regionId ?? MOVER_UNKNOWN,
			+(path?.to.x ?? MOVER_UNKNOWN).toFixed( 1 ),
			+(path?.to.z ?? MOVER_UNKNOWN).toFixed( 1 ),
			path?.durationMs ?? MOVER_UNKNOWN,
			path?.startedAtMs ?? MOVER_UNKNOWN
		];
	} );
}

/*
================
diagnosticTargetEffects

The newest effects tied to the selected target, as flat rows of
DIAGNOSTIC_TARGET_EFFECT_FIELDS numbers: [clockAtMs, skill, token, source,
ownLink, restored, receivedAtMs, remainingMs, durationMs]. source is 1 for
the local player's half of a link to the target, 0 for a row on the target
itself. clockAtMs is the simulation clock the interface draws with, so a
gauge in the screenshot can be checked against the time it should show.
================
*/
export function diagnosticTargetEffects(
	game: Pick<GameplayState, "target" | "attachedEffects"> | null | undefined,
	clockAtMs: number
): number[] {
	const target = game?.target;
	if ( !target ) return [];
	const tied = (game.attachedEffects ?? []).filter( row => row.gid === target || row.subject?.gid === target );
	return tied.slice( -MAX_DIAGNOSTIC_TARGET_EFFECTS ).flatMap( row => [
		clockAtMs,
		row.skill,
		row.token,
		row.subject?.gid === target ? 1 : 0,
		row.ownLink ? 1 : 0,
		row.restored ? 1 : 0,
		row.receivedAtMs ?? TARGET_EFFECT_UNKNOWN,
		row.remainingMs ?? TARGET_EFFECT_UNKNOWN,
		row.durationMs ?? TARGET_EFFECT_UNKNOWN
	] );
}

/*
================
diagnosticActors

The presented entities shaped for DiagnosticState: nearest the local
pose first (presented order when there is no local pose), capped at
MAX_DIAGNOSTIC_ACTORS, coordinates at millimetre precision so a
partial sink of well under a unit survives the rounding.
================
*/
export function diagnosticActors(
	entities: readonly import("@/engine/contracts/world").EntityState[],
	local: RegionXZ | null | undefined
): DiagnosticActor[] {
	return nearestFirst( entities, local ).slice( 0, MAX_DIAGNOSTIC_ACTORS ).map( entity => ({
		gid: entity.gid,
		kind: entity.kind,
		name: entity.name,
		region: "0x" + entity.regionId.toString( 16 ).toUpperCase(),
		x: +entity.x.toFixed( 3 ),
		y: +entity.y.toFixed( 3 ),
		z: +entity.z.toFixed( 3 )
	}) );
}

/*
================
diagnosticCompanions

Owned COS rows for state.json (#4222): no inventories, so the pet
survives the per-field size omit that drops fat cosRecords.
================
*/
export function diagnosticCompanions(
	records: readonly import("@/engine/contracts/gameplay").CosRecord[] | null | undefined
): DiagnosticCompanion[] {
	if ( !records?.length ) return [];
	return records.map( record => ({
		gid: record.gid,
		band: record.band,
		hp: record.hp,
		status: record.status,
		dead: record.dead,
		...(record.commandMode !== undefined ? { commandMode: record.commandMode } : {}),
		...(record.assistTarget ? { assistTarget: record.assistTarget } : {})
	}) );
}
