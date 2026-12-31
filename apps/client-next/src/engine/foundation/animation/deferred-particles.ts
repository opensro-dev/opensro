/*
===========================================================================

deferred-particles.ts - occlusion-queried EFP emitters and their clock

Light effects behind an occlusion query (AAEA80/AEC0D0/AEC180) fade by
visibility and tick only while drawn. The renderer owns this frame clock;
visibility gates actual 50 ms EFP ticks, not just fragment opacity.

===========================================================================
*/

import { createModifierDelta } from "@/engine/foundation/rendering/modifier-delta";
import { RENDERED_ACTORS } from "./character-budget";
import type { CharacterActor } from "@/engine/contracts/character";
/*
================
createDeferredParticles
================
*/
// A2E980 / AAEA80 / AEC0D0 / AEC180. The renderer owns this frame clock;
// visibility gates actual 50-ms EFP ticks, not just fragment opacity.
export function createDeferredParticles() {
	let previousSeconds: number | null = null;
	let deltaFor = createModifierDelta(), frame = 0, delta = 0, tickRemainder = 0, ticks = 0, queryRemainder = 0;
	const rows = new Map<
		number,
		{
			model: string;
			sourceTime: number;
			alpha: number;
			instanceAlpha: number;
			deferred: boolean;
			visible: boolean;
			last: number;
			time: number;
			draw: boolean;
			presented: number;
		}
	>();
	let queued: readonly number[] = [],
		eligible: readonly number[] = [],
		due = false,
		issued: Map<number, object> | null = null;
	return {
		begin( seconds: number, actors: readonly CharacterActor[], enabled = true, night = true ) {
			if ( previousSeconds !== null && seconds < previousSeconds ) tickRemainder = 0;
			previousSeconds = seconds;
			delta = deltaFor( seconds );
			frame = (frame + 1) >>> 0;
			tickRemainder += delta;
			ticks = Math.trunc( tickRemainder / 50 );
			tickRemainder -= ticks * 50;
			if ( !actors.length && !rows.size ) return;
			const keep = new Set<number>();
			for ( let actorIndex = 0, actorList = actors; actorIndex < actorList.length; actorIndex++ ) {
				const actor = actorList[actorIndex]!;
				if ( !actor.deferredParticle ) continue;
				keep.add( actor.gid );
				let row = rows.get( actor.gid );
				if ( !row || row.model !== actor.model || actor.time < row.sourceTime ) {
					row = {
						model: actor.model,
						sourceTime: actor.time,
						alpha: 0,
						instanceAlpha: 255,
						deferred: true,
						visible: false,
						last: frame,
						time: 0,
						draw: false,
						presented: 0
					};
					rows.set( actor.gid, row );
				} else row.sourceTime = actor.time;
				const route = actor.deferredParticle.lodHidden ?
					"hidden" :
					particleRenderRoute(
						actor.deferredParticle.offset,
						true,
						enabled,
						!!actor.deferredParticle.nightOnly,
						night
					);
				row.deferred = route === "deferred";
				row.draw = route === "immediate";
				// AEC4B0 -> AEC040: disabled queries use ordinary depth rendering and
				// still tick even if a previous query left instance alpha at zero.
				if ( row.draw ) row.time += ticks / 20;
			}
			if ( keep.size > RENDERED_ACTORS ) throw Error( "Deferred particle capacity exceeded" );
			for ( const gid of rows.keys() ) if ( !keep.has( gid ) ) rows.delete( gid );
			queued = [];
			eligible = [];
			due = false;
		},
		plan( ids: readonly number[], enabled: ReadonlySet<number> ) {
			if (
				ids.length > RENDERED_ACTORS || new Set( ids ).size !== ids.length || ids.some( id => !rows.has( id ) )
			) throw Error( "Invalid deferred particle queue" );
			queued = ids;
			eligible = ids.filter( id => enabled.has( id ) );
			if ( !ids.length ) return;
			queryRemainder += delta;
			due = queryRemainder > 500;
			if ( due ) queryRemainder %= 500;
		},
		// Whether this frame sends the planned query. One query in flight at
		// a time: the device owner refuses a second while one is pending, so
		// the slot is spent and the next slot asks again. The answer lands
		// through deliver(), between frames; the native fade (AEC0D0) ramps
		// alpha at 1.5 per ms, so consuming it a frame late changes nothing
		// visible - and no frame ever waits on the GPU for it (#2573).
		issue() {
			if ( !due || !eligible.length || issued ) return false;
			// A retained crowd may draw the same plan again after delivery.
			// Spend the slot once, even when the answer arrived between draws.
			due = false;
			issued = new Map( eligible.map( id => [ id, rows.get( id )! ] ) );
			return true;
		},
		eligible: () => eligible,
		deliver( results: readonly boolean[] ) {
			if ( !issued || results.length !== issued.size ) throw Error( "Invalid particle query results" );
			let i = 0;
			for ( const [id, asked] of issued ) {
				// A row replaced since its query was issued starts dark:
				// the answer belongs to the row that was asked about.
				const row = rows.get( id );
				if ( row === asked ) row.visible = results[i]!;
				i++;
			}
			issued = null;
		},
		complete() {
			const enabled = new Set( eligible );
			for ( let idIndex = 0, idList = queued; idIndex < idList.length; idIndex++ ) {
				const id = idList[idIndex]!;
				const row = rows.get( id )!,
					allowed = enabled.has( id ),
					visible = allowed ? row.visible : false;
				if ( !advanceDeferredAlpha( row, visible, frame, delta ) ) {
					row.draw = false;
					continue;
				}
				row.instanceAlpha = row.alpha;
				row.draw = (allowed || due) && row.alpha > 0;
				if ( row.draw ) row.time += ticks / 20;
			}
		},
		sample: ( gid: number ) => rows.get( gid ),
		/*
		================
		presentedTime

		A drawn row's time for presentation: its ticked time plus how far
		into the next 50 ms tick this frame is (particle-presentation.ts
		smoothing deviation), never below what the row presented last. The
		frame's remainder is shared by every row, and a row that was not
		drawn did not tick: drawn again, its time plus a smaller remainder
		fell up to a tick behind what its emitter history last reached, and
		the emitter took it for a source restart (#6065: a dungeon room's
		crystal glows started over each time a monster passed in front of
		them). The result stays inside the row's current tick, so it never
		changes the tick the row samples.
		================
		*/
		presentedTime( gid: number ): number | undefined {
			const row = rows.get( gid );
			if ( !row ) return undefined;
			row.presented = Math.max( row.time + tickRemainder / 1000, row.presented );
			return row.presented;
		},
		reset() {
			previousSeconds = null;
			rows.clear();
			queued = [];
			eligible = [];
			issued = null;
			deltaFor = createModifierDelta();
			frame =
				delta =
				tickRemainder =
				ticks =
				queryRemainder =
					0;
		}
	};
}
/*
================
particleQueryPoint
================
*/
// AAEA80 offsets the query point towards the camera by byte90 - 1.
export function particleQueryPoint(
	position: readonly number[],
	camera: readonly number[],
	offset: number
): readonly number[] {
	if (
		position.length !== 3 || camera.length !== 3 || !position.every( Number.isFinite ) ||
		!camera.every( Number.isFinite ) || !Number.isInteger( offset ) || offset < 1 || offset > 255
	) throw Error( "Invalid particle query point" );
	const f = Math.fround,
		d = position.map( ( v, i ) => f( camera[i]! - v ) ),
		length = f( Math.sqrt( f( d.reduce( ( n, v ) => n + v * v, 0 ) ) ) ),
		inverse = f( length > 0 ? 1 / length : 0 );
	return position.map( ( v, i ) => f( v + f( f( d[i]! * inverse ) * (offset - 1) ) ) );
}

export interface DeferredVisibility {
	alpha: number;
	visible: boolean;
	last: number;
}
/** AEC0D0: a missing previous-frame stamp clears alpha without stamping. */
/*
================
advanceDeferredAlpha
================
*/
export function advanceDeferredAlpha(
	row: DeferredVisibility,
	visible: boolean,
	frame: number,
	delta: number
): boolean {
	row.visible = visible;
	if ( visible ) row.alpha = Math.min( 255, row.alpha + Math.trunc( delta * 1.5 ) );
	else if ( row.last !== ((frame - 1) >>> 0) ) {
		row.alpha = 0;
		return false;
	} else row.alpha = Math.max( 0, row.alpha - Math.trunc( delta * 1.5 ) );
	row.last = frame;
	return true;
}

/** AEC4B0: active instance, backend present, no pending start delay. */
/*
================
particleRenderRoute
================
*/
export function particleRenderRoute(
	offset: number,
	queriesSupported: boolean,
	lightEffect: boolean,
	nightOnly: boolean,
	night: boolean
): "hidden" | "deferred" | "immediate" {
	if ( nightOnly && !night ) return "hidden";
	return offset > 0 && queriesSupported && lightEffect ? "deferred" : "immediate";
}
