import type { CharacterActor } from "@/engine/contracts/character";
import type { EntityState } from "@/engine/contracts/world";
import type { Pose } from "@/engine/contracts/gameplay";
import { radians } from "@/engine/foundation/math/angles";
import { createDining } from "../animation/tavern-dining";
import { dishes, nearestSeat, tableSeats } from "@/engine/foundation/gameplay/tavern-dining";

import { innLocal, innPoint } from "@/engine/foundation/gameplay/tavern-walk";

type Diner = { seat: number; since: number; leaving?: number; meal?: { drink: boolean; item: number; at: number; }; };
export function createDiners( { diningReady, diningControl } = createDining() ) {
	const seats = tableSeats();
	const seated = new Map<number, Diner>();

	// Only the server's item-use visual starts a bite, including for spectators.
	function dine( gid: number, item: number, now: number ) {
		const row = seated.get( gid );
		if ( !row || row.leaving !== undefined || !dishes.some( d => d.id === item ) ) return;
		row.meal = { item, at: Math.max( now, row.since + 1 ), drink: item >= 61003 };
	}
	function finishingMeal( gid: number, now: number ) {
		const row = seated.get( gid );
		return !!row?.meal && now < row.meal.at + 3;
	}
	function served( gid: number ) {
		return seated.get( gid )?.meal?.item;
	}
	function diners(
		entities: readonly EntityState[],
		local: number | undefined,
		p: Pose | undefined,
		now: number
	) {
		const active = new Set<number>();
		if ( p && diningReady() ) {
			for ( const e of entities ) {
				if ( e.movementMode !== 4 && !seated.has( e.gid ) ) continue;
				if ( e.mountedOn || e.appearanceState?.[0] === 2 || e.kind !== "player" && e.gid !== local ) continue;
				const seat = nearestSeat( e.gid === local ? p : e );
				if ( seat < 0 ) continue;
				const previous = seated.get( e.gid );
				if ( e.movementMode !== 4 ) {
					if ( previous?.seat === seat ) {
						previous.leaving ??= now;
						if ( now - previous.leaving < .72 ) active.add( e.gid );
					}
					continue;
				}
				active.add( e.gid );
				if ( previous?.seat !== seat || previous.leaving !== undefined ) {
					seated.set( e.gid, { seat, since: now } );
				}
			}
		}
		for ( const id of seated.keys() ) if ( !active.has( id ) ) seated.delete( id );
		return seated;
	}
	function tableActor( actor: CharacterActor, diner: Diner, now: number ): CharacterActor {
		const seat = seats[diner.seat]!, elapsed = now - diner.since;
		const age = diner.meal ? now - diner.meal.at : -1;
		const time = diner.leaving !== undefined ?
			Math.max( 0, 1 - (now - diner.leaving) / .72 ) :
			elapsed < 1 ?
			Math.max( 0, elapsed ) :
			age >= 0 && age < 3 ?
			(diner.meal?.drink ? 4 : 1) + age :
			7 + (elapsed - 1) % 2;
		const start = innLocal( actor.pose ), end = innLocal( seat.pose );
		const f = Math.min( 1, Math.max( 0, diningControl( time, 4 ) ) );
		const pose = innPoint( start.x + (end.x - start.x) * f, start.z + (end.z - start.z) * f, seat.floor );
		return Object.freeze( {
			...actor,
			pose: { ...pose, yaw: radians( seat.yaw ) },
			clip: seat.room === 2 ? "inn-cushion" : "inn-bench",
			time,
			loop: false,
			layers: undefined,
			modelAnimation: undefined,
			boneRotation: undefined,
			animationLod: undefined,
			clock: undefined
		} );
	}

	return { dine, diners, tableActor, served, finishingMeal };
}
