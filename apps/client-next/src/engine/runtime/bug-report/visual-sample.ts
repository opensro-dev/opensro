/*
===========================================================================

visual-sample.ts - correlate attached effects with the replay clock

A mounted player's flash can repeat without a new packet. A slow phone
can leave a glowing weapon behind before the report is filed. Sample the
published actors once per journal sample, before renderer culling. Their
clocks distinguish an actor restart from an uninterrupted loop. These
are candidate effects, not proof of a draw, visibility or GPU time.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import { crc32 } from "@/engine/foundation/archive/zip";
import { EFFECT_PROGRAM_PREFIX } from "@/engine/foundation/assets/effect-programs";
import type { ParticleGraphFacts } from "@/engine/foundation/rendering/gpu-facts";
import { planarDistanceSquared, type RegionXZ } from "@/engine/foundation/world/world-space";

export const VISUAL_SAMPLE_LIMIT = 12;
const MS_PER_SECOND = 1000;
const NO_MOUNT = 0;
const MAX_HOLDER_LINKS = 8;
const ENCODER = new TextEncoder();

/*
================
attachedProgram

Only catalogue effect programs carried by a holder. Never include chat,
character names, equipment contents or free-form paths in the sample.
================
*/
function attachedProgram( actor: CharacterActor ): boolean {
	return !!actor.attachment && actor.model.startsWith( EFFECT_PROGRAM_PREFIX );
}

/*
================
rootHolder

Follow intermediate effect models even when the child was published first.
Keep the last known gid for missing actors and the direct link for cycles.
================
*/
function rootHolder( direct: number, actors: ReadonlyMap<number, CharacterActor> ): number {
	let gid = direct;
	for ( let depth = 0; depth < MAX_HOLDER_LINKS; depth++ ) {
		const parent = actors.get( gid )?.attachment;
		if ( !parent ) return gid;
		gid = parent.gid;
	}
	return direct;
}

/*
================
visualRow

[effect gid, holder gid, mount gid, catalogue checksum, age in ms, loop,
worn, hidden by LOD]. Match the checksum against crc32 of the UTF-8 bytes
of effectProgramModel(path) in the reported build. Gids are session-local.
Worn describes the direct attachment, including staged effect models.
It does not identify equipment.
================
*/
function visualRow( actor: CharacterActor, actors: ReadonlyMap<number, CharacterActor> ): number[] {
	const attachment = actor.attachment!;
	const holder = rootHolder( attachment.gid, actors );
	return [
		actor.gid,
		holder,
		actors.get( holder )?.mountedOn ?? NO_MOUNT,
		crc32( ENCODER.encode( actor.model ) ),
		Math.round( actor.time * MS_PER_SECOND ),
		Number( actor.loop ),
		Number( !!attachment.worn ),
		Number( !!actor.deferredParticle?.lodHidden )
	];
}

/*
================
keepNearest

Measure each candidate once and retain at most the report's row limit.
Equal distances keep publication order.
================
*/
function keepNearest( rows: CharacterActor[], distances: number[], actor: CharacterActor, distance: number ) {
	let index = rows.length;
	while ( index && distances[index - 1]! > distance ) index--;
	if ( index === VISUAL_SAMPLE_LIMIT ) return;
	if ( rows.length === VISUAL_SAMPLE_LIMIT ) {
		rows.pop();
		distances.pop();
	}
	rows.splice( index, 0, actor );
	distances.splice( index, 0, distance );
}

/*
================
visualSample

Bound both the archive and checksum work. Keep the total before truncation.
The existing graph counters cover the whole frame, including effects
without holders. A zero count after leaving a crowd is useful too.
================
*/
export function visualSample(
	actors: readonly CharacterActor[],
	local: RegionXZ | undefined,
	graphs?: ParticleGraphFacts
) {
	const byGid = new Map<number, CharacterActor>();
	const effects: CharacterActor[] = [];
	const distances: number[] = [];
	let attachedPrograms = 0;
	for ( const actor of actors ) {
		byGid.set( actor.gid, actor );
		if ( !attachedProgram( actor ) ) continue;
		attachedPrograms++;
		keepNearest( effects, distances, actor, local ? planarDistanceSquared( local, actor.pose ) : 0 );
	}
	return {
		attachedPrograms,
		visualRows: effects.flatMap( actor => visualRow( actor, byGid ) ),
		...(graphs ?
			{
				graphsAlive: graphs.graphsAlive,
				graphsHeld: graphs.graphsHeld,
				graphsTicks: graphs.graphsTicks
			} :
			{})
	};
}
