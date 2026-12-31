import { createHarbour } from "@/engine/foundation/gameplay/harbour";
import { servings, serveMatrices, placeDish } from "./serving";
import type { CharacterActor } from "@/engine/contracts/character";
import type { GeometryCommands, GeometryDraw } from "./internal/gpu-contract";
import { placement } from "@/engine/foundation/rendering/world-math";
import { scaleBasis } from "@/engine/foundation/rendering/world-math";

// The service rig carries the tray 2.62–2.85 units forward, between both palms.
// A socket from an earlier actor snapshot can trail a turning or walking server.
// Keep the measured grip on that frame, then resume tracking the hand bones.
function heldTray(
	actor: CharacterActor,
	region: number,
	left: CharacterActor["pose"] | null,
	right: CharacterActor["pose"] | null
) {
	const p = actor.pose;
	const tray = placement( p.regionId, region, p.x, p.y, p.z, p.yaw );
	const t = actor.time;
	const reach = t >= 3 && t <= 5 ? Math.sin( (t - 3) * Math.PI / 2 ) ** 2 : 0;
	const stride = t <= 1 ? Math.sin( t * Math.PI * 2 ) : 0;
	const forward = 2.62 + .23 * reach;
	tray[12]! += forward * tray[8]!;
	tray[13]! += 10.68 + .31 * reach - .26 * stride * stride;
	tray[14]! += forward * tray[10]!;
	if ( left && right ) {
		const l = placement( left.regionId, region, left.x, left.y, left.z, p.yaw );
		const r = placement( right.regionId, region, right.x, right.y, right.z, p.yaw );
		const x = (l[12]! + r[12]!) / 2, y = (l[13]! + r[13]!) / 2, z = (l[14]! + r[14]!) / 2;
		if ( Math.hypot( x - tray[12]!, y - tray[13]!, z - tray[14]! ) < .4 ) {
			tray[12] = x;
			tray[13] = y;
			tray[14] = z;
		}
	}
	tray[13]! += .24;
	return tray;
}

export function createDiningDraw( harbour = createHarbour() ) {
	const { serviceFrame, shiftTime, served, meals: { diningControl } } = harbour;
	const draws = new Map<number, GeometryDraw[]>();
	function clear( gpu?: GeometryCommands | null ) {
		for ( const row of draws.values() ) for ( const draw of row ) gpu?.release( draw );
		draws.clear();
	}
	function draw(
		actors: readonly CharacterActor[],
		region: number,
		gpu: GeometryCommands,
		rows: GeometryDraw[],
		socket: ( gid: number, bone: string ) => CharacterActor["pose"] | null
	) {
		const live = new Set<number>();
		if ( region ) {
			for ( const actor of actors ) {
				if ( actor.opacity === 0 ) continue;
				if ( actor.clip === "inn-service" ) {
					const left = socket( actor.gid, "Bip01 L Hand" ), right = socket( actor.gid, "Bip01 R Hand" );
					const tray = heldTray( actor, region, left, right );
					live.add( actor.gid );
					const parts = draws.get( actor.gid ) ?? servings.map( g => gpu.upload( g ) );
					draws.set( actor.gid, parts );
					const visit = serviceFrame( performance.now() / 1000 );
					if ( visit ) {
						rows.push( parts[0] = gpu.updateInstances( parts[0]!, tray ) );
						if ( visit.slot >= 0 ) {
							const { goal, lift, slot } = visit;
							const target = placement( goal.regionId, region, goal.x, goal.y, goal.z, actor.pose.yaw );
							const meal = placeDish( tray, target, lift );
							rows.push( parts[slot + 3] = gpu.updateInstances( parts[slot + 3]!, meal ) );
						}
					} else {serveMatrices( tray, region, shiftTime() ).forEach( ( m, i ) => {
							if ( m.length ) rows.push( parts[i] = gpu.updateInstances( parts[i]!, m ) );
						} );}
					continue;
				}
				if ( !harbour.meals.utensils.length || (actor.clip !== "inn-bench" && actor.clip !== "inn-cushion") ) {
					continue;
				}
				live.add( actor.gid );
				const t = actor.time, drink = t >= 4.4 && t < 6.8;
				if ( !drink && (t < 1.27 || t >= 3.5) ) continue;
				const hand = socket( actor.gid, "Bip01 R Hand" );
				if ( !hand ) continue;
				const matrix = placement( hand.regionId, region, hand.x, hand.y, hand.z, actor.pose.yaw );
				const tilt = diningControl( t, 3 ), s = Math.sin( tilt ), c = Math.cos( tilt );
				for ( let j = 0; j < 3; j++ ) {
					const y = matrix[j + 4]!, z = matrix[j + 8]!;
					matrix[j + 4] = c * y - s * z;
					matrix[j + 8] = s * y + c * z;
				}
				scaleBasis( matrix, actor.scale );
				let parts = draws.get( actor.gid );
				if ( !parts ) {
					parts = harbour.meals.utensils.map( g => gpu.upload( g ) );
					draws.set( actor.gid, parts );
				}
				function show( i: number ) {
					const updated = gpu.updateInstances( parts![i]!, matrix );
					parts![i] = updated;
					rows.push( updated );
				}
				const item = served( actor.gid );
				show( drink ? (item === 61003 ? 4 : 0) : 1 );
				if ( t >= 1.65 && t < 2.52 ) show( item === 61002 ? 3 : 2 );
			}
		}
		for ( const [gid, parts] of draws ) {
			if ( !live.has( gid ) ) {
				for ( const part of parts ) gpu.release( part );
				draws.delete( gid );
			}
		}
	}
	return { draw, clear };
}
