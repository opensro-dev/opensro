import type { CharacterActor } from "@/engine/contracts/character";
import { radians } from "../math/angles";
import { innPoint } from "./tavern-walk";
import { tableSeats, guestSeats } from "./tavern-dining";

// Use fully skinned visitors. Warehouse keepers include a fixed chest at their feet.
// Model-space measurements from each seated rig: sole and seat contact.
// Cross-legged guests rest directly on the silk cushions in the loft.
const diners = [
	[ "easteuropequest_unionleader_kafros", .52, 4.86 ],
	[ "khotanshop_designer", 1.03, 5.18 ],
	[ "rocmountainquest_youngwoman2", 1.03, 5.18 ],
	[ "easteuropesystem_guild", -.15, 4.84 ],
	[ "easteuropequest_adventure", -.15, 4.84 ],
	[ "easteuropeshop_smith", -.15, 5.11 ],
	[ "chinashop_herbalistman", 1.49, 1.49 ],
	[ "chinaquest_doctor", 1.49, 1.49 ]
] as const;
const first = 289610;

export function houseTime() {
	return (performance.timeOrigin + performance.now()) / 1000 % 96;
}

// Seconds, position in the main aisle, heading in quarter turns.
// Turn in place before walking away from the bar or either table.
const route = [
	[ 0, -23, -19, 2 ],
	[ 1, -23, -19, 2 ],
	[ 1.8, -23, -19, 0 ],
	[ 2.6, -23, -16, 0 ],
	[ 3, -23, -16, 1 ],
	[ 8, -1, -16, 1 ],
	[ 8.4, -1, -16, 0 ],
	[ 9, -1, -13.75, 0 ],
	[ 12, -1, -13.75, 0 ],
	[ 12.6, -1, -16, 0 ],
	[ 13, -1, -16, -1 ],
	[ 21, -30, -16, -1 ],
	[ 21.4, -30, -16, 0 ],
	[ 22, -30, -13.75, 0 ],
	[ 25, -30, -13.75, 0 ],
	[ 25.6, -30, -16, 0 ],
	[ 26, -30, -16, 1 ],
	[ 28, -23, -16, 1 ],
	[ 28.4, -23, -16, 2 ],
	[ 29.2, -23, -19, 2 ],
	[ 32, -23, -19, 2 ]
] as const;
export function service( t: number ) {
	t %= 32;
	const index = route.findIndex( r => r[0] > t );
	const [start, x, z, a] = route[index - 1]!, [end, u, v, b] = route[index]!;
	const f = (t - start) / (end - start), walk = x !== u || z !== v;
	const stride = Math.round( (end - start) * 1.3 ) * f;
	const phase = walk ? ((v < z && a === 0 ? -stride : stride) + 10) % 1 : start === 9 || start === 22 ? 3 + 2 * f : 2;
	return {
		pose: {
			...innPoint( x + (u - x) * f, z + (v - z) * f, 230 ),
			yaw: radians( -Math.PI / 4 + (a + (b - a) * f * f * (3 - 2 * f)) * Math.PI / 2 )
		},
		time: phase
	};
}
const exchanges = [
	[ [ "See that sail beyond the reeds?", "That junk owes me a crate of tea." ], [
		"Storm coming downriver.",
		"Then we have time for another round."
	], [ "Silk for Hotan on the ebb?", "Tea first. Silk can wait for dry weather." ] ],
	[ [ "You sold the ginseng already?", "Traded it for a seat on the ferry." ], [
		"Bram still owes me six coins.",
		"Take it in dumplings. I would."
	], [ "Did you weigh those bales twice?", "Once for the tax man, once for me." ] ],
	[ [ "Who taught you to play darts?", "The carpenter who patches the wall." ], [
		"One more throw after supper?",
		"Only if you stand behind me."
	], [ "Double sixteen for the last cup?", "On your own tab this time." ] ],
	[ [ "I know this tune from Jangan.", "My sister played it at the spring fair." ], [
		"Can you see the stage from there?",
		"Just the lanterns. I can hear every note."
	], [ "Kali played us home in the fog.", "Aye, and you rowed right past the pier." ] ]
] as const;
export function chatter( room: number, t: number, x: number, z: number ) {
	const rows: Array<[number, { text: string; channel: number; }]> = [];
	const turn = t % 16;
	const pair = room === 0 ? 0 : room === 2 ? 3 : turn < 8 ? 1 : 2;
	const seat = tableSeats()[guestSeats[pair * 2]!]!;
	const local = turn % 8;
	if ( Math.hypot( x - seat.edge, z - seat.z ) > 49 || local % 4 > 3.25 || room !== 1 && turn >= 8 ) return rows;
	const reply = local >= 4 ? 1 : 0;
	const line = exchanges[pair]![Math.floor( t / 16 ) % exchanges[pair]!.length]![reply];
	rows.push( [ first + pair * 2 + reply, { text: line, channel: 0 } ] );
	return rows;
}
export function tavernCrowd(
	room: number,
	t: number,
	visit?: { room: number; frame: ReturnType<typeof service>; },
	ambientTime = t
): CharacterActor[] {
	const seats = tableSeats();
	const actors: CharacterActor[] = [];
	const person = ( i: number ) => ({
		gid: first + i,
		model: "/assets/npc/npc/npc/" + (diners[i]?.[0] ?? "chinashop_dignifiedgirl") + ".glb",
		loop: false,
		pickable: false,
		scale: 1
	});
	for ( const [i, index] of guestSeats.entries() ) {
		const seat = seats[index]!;
		if ( seat.room !== room ) continue;
		// Each guest gestures during their line, then takes a bite and a sip.
		const turn = (i === 4 || i === 5 ? 8 : 0) + 4 * (i % 2);
		const phase = (t + 16 - turn) % 16;
		const time = phase < 3.25 ?
			9 + phase * 2 / 3.25 :
			phase >= 4 && phase < 7 ?
			phase - 3 :
			phase >= 10 && phase < 13 ?
			phase - 6 :
			7 + phase % 2;
		const [, sole, contact] = diners[i]!;
		const scale = room === 2 ? 1 : 4.6 / (contact - sole);
		const y = seat.floor + (room === 2 ? 2.4 : 0) - sole * scale;
		actors.push( {
			...person( i ),
			scale,
			pose: { ...seat.pose, y, yaw: radians( seat.yaw ) },
			clip: room === 2 ? "inn-cushion" : "inn-bench",
			time,
			height: room === 2 ? 13 : 16
		} );
	}
	if ( room === (visit?.room ?? 1) ) {
		actors.push( { ...person( 8 ), ...(visit?.frame ?? service( ambientTime )), clip: "inn-service", height: 19 } );
	}
	return actors;
}
