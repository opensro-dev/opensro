import { tableSeats } from "@/engine/foundation/gameplay/tavern-dining";

import { innPoint, roomAt } from "@/engine/foundation/gameplay/tavern-walk";
import { houseTime } from "@/engine/foundation/gameplay/tavern-crowd";
import { radians } from "@/engine/foundation/math/angles";

export const menu = [ "Jangan dumplings", "Rice dumpling soup", "Sweet rice drink", "Jasmine tea" ] as const;
import type { ServiceState, WaitressKey as Key } from "@/engine/contracts/gameplay";
function serverTime( snapshot: ServiceState, now: number ) {
	return snapshot.Now + performance.timeOrigin + now * 1000 - snapshot.received;
}
export function ticketFor( snapshot: ServiceState | undefined, gid: number, now: number ) {
	if ( !snapshot?.Position ) return;
	const t = snapshot.Trip;
	if ( !t || t.GID !== gid || t.Stage === "leave" ) {
		return { stage: "queued" as const, position: snapshot.Position, slot: -1, eta: 0 };
	}
	return {
		stage: t.Stage,
		position: 1,
		slot: t.Slot,
		eta: Math.max( 0, Math.ceil( (t.Due - serverTime( snapshot, now )) / 1000 ) )
	};
}
export function createService() {
	const seats = tableSeats();
	let state: ServiceState | undefined;
	function syncService( next?: ServiceState ) {
		state = next;
	}

	function shiftTime() {
		return state ? (serverTime( state, performance.now() / 1000 ) - state.Idle) / 1000 % 32 : houseTime();
	}

	function waitressLine( now: number ) {
		const t = state?.Trip;
		if ( !state || !t ) return;
		const age = (serverTime( state, now ) - t.Start) / 1000;
		if ( t.Stage === "menu" && age < 4 ) return "Bram just opened the steamer. Hungry?";
		if ( t.Stage === "pickup" && age >= t.Keys.at( -1 )![0] ) {
			return [
				"Bram, a basket of dumplings!",
				"One bowl of soup, Bram!",
				"A cup of sweet rice drink, Bram!",
				"Bram, fresh jasmine tea, please!"
			][t.Slot];
		}
		if ( t.Stage === "served" ) {
			return t.Slot < 2 ?
				"Mind the steam! Fresh from the kitchen." :
				"A cup for the road. To a safe crossing!";
		}
	}
	// The server sends timed turns and straight legs. Interpolate between
	// updates so late arrivals join the same walk without replaying it.
	function sample( keys: Key[], age: number ) {
		let [start, x, z, y, yaw] = keys[0]!, time = 2;
		for ( const [end, u, v, h, angle] of keys.slice( 1 ) ) {
			if ( age < end ) {
				const f = Math.max( 0, (age - start) / (end - start) );
				if ( x !== u || z !== v ) time = Math.max( 1, Math.round( (end - start) * 1.6 ) ) * f % 1;
				x += (u - x) * f;
				z += (v - z) * f;
				y += (h - y) * f;
				yaw += (angle - yaw) * f * f * (3 - 2 * f);
				break;
			}
			start = end;
			x = u;
			z = v;
			y = h;
			yaw = angle;
		}
		return { pose: { ...innPoint( x, z, y ), yaw: radians( yaw - Math.PI / 4 ) }, time };
	}
	function serviceFrame( now: number ) {
		if ( !state?.Trip ) return;
		const { Stage: stage, Start: start, Slot: slot, Seat: seat, Keys: keys } = state.Trip;
		const elapsed = (serverTime( state, now ) - start) / 1000;
		const frame = sample( keys, elapsed );
		const [end, x, z, y] = keys.at( -1 )!;
		const age = elapsed - end;
		const lift = stage === "return" ?
			Math.max( 0, Math.min( 1, age / 1.25 ) ) :
			stage === "pay" || stage === "served" ?
			1 :
			0;
		if ( stage === "return" && age >= 0 ) frame.time = 3 + lift;
		if ( stage === "pay" ) frame.time = 4;
		if ( stage === "served" ) frame.time = 4 + Math.min( 1, Math.max( 0, age ) );
		// The long bench is served through the gap between adjacent guests.
		// Keep the inner strip clear of the decorative bowls at the edge.
		const place = seats[seat]!;
		const goal = place.longTable ?
			innPoint( -5 + (seat % 2 ? .92 : -.92), place.z, 238.7 ) :
			innPoint(
				x + (seat % 2 ? 1 : -1) * .92,
				place.z + (place.z < z ? 1 : -1) * (y === 295 ? 1.65 : 1.75),
				y + (y === 295 ? 5.75 : 8.7)
			);
		return {
			frame,
			room: roomAt( frame.pose ),
			goal,
			lift,
			slot: stage === "return" || stage === "pay" || stage === "served" ? slot : -1
		};
	}

	return { shiftTime, serviceFrame, waitressLine, syncService };
}
