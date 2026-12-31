import type { Pose } from "@/engine/contracts/gameplay";
import { innLocal, innPoint, roomAt, aislePath, pierAt, verandaPath } from "./tavern-walk";

type Point = Pick<Pose, "regionId" | "x" | "z" | "y">;
export const dishes = [
	{ id: 61001, action: "Eat dumplings" },
	{ id: 61002, action: "Eat soup" },
	{ id: 61003, action: "Sip sweet rice drink" },
	{ id: 61004, action: "Sip jasmine tea" }
] as const;

// Same centre lines as square() and loft() in the Blender generator.
// Pathfinding stops in the aisle. Only the seated pose extends onto the bench.
export const guestSeats = [ 0, 1, 8, 9, 12, 13, 16, 17 ] as const;
const tables = [
	[ -40, 18, 0 ],
	[ -20, 18, 0 ],
	[ 42, 18, 0 ],
	[ -44, -10, 1 ],
	[ -30, -10, 1 ],
	[ -15, -10, 1 ],
	[ -1, -10, 1 ],
	[ -7, -23, 1 ],
	[ 47, -21, 2 ],
	[ 47, -10, 2 ],
	[ -37, -22, 2 ],
	// Keep the first eleven pairs stable for the network seat IDs.
	[ -5, 9.25, 0 ],
	[ -5, 12.75, 0 ],
	[ -5, 16.25, 0 ],
	[ -5, 19.75, 0 ]
] as const;
export function tableSeats() {
	return tables.flatMap( ( [x, z, room] ) =>
		[ -1, 1 ].map( side => {
			const floor = room === 2 ? 295 : 230;
			const edge = x + side * (room === 2 ? 7.2 : 5.82);
			return {
				room,
				longTable: room === 0 && x === -5,
				edge,
				z,
				floor,
				approach: innPoint( edge, z, floor ),
				pose: innPoint( x + side * (room === 2 ? 3.78 : 3.86), z, floor ),
				yaw: -Math.PI / 4 - side * Math.PI / 2
			};
		} )
	);
}
export function nearestSeat( p: Point, range = 1, used?: ReadonlySet<number> ) {
	const room = roomAt( p );
	if ( !room && !pierAt( p ) ) return -1;
	const { x, z } = innLocal( p );
	let best = -1;
	for ( const [i, s] of tableSeats().entries() ) {
		if ( s.room !== room || Math.abs( p.y - s.floor ) > 5 || used?.has( i ) ) continue;
		const d = Math.hypot( s.edge - x, s.z - z );
		if ( d <= range ) {
			range = d;
			best = i;
		}
	}
	return best;
}
export function tableRoute( p: Pose, id: number ) {
	const seat = tableSeats()[id];
	if ( !seat || roomAt( p ) !== seat.room || (!seat.room && !pierAt( p )) ) return [];
	const { x, z } = innLocal( p );
	if ( Math.hypot( x - seat.edge, z - seat.z ) > 58 ) return [];
	if ( seat.room ) return aislePath( p, seat.approach, seat.floor );
	return verandaPath( p, seat.approach );
}
