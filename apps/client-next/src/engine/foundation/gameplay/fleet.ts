/*
===========================================================================
fleet.ts - nearby ships and deck-relative crew, port-only. A remote
captain's server position moves the whole crew, including local riders.
===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { DeckState } from "./ship-deck";
import { characterHeadingYaw } from "@/engine/foundation/math/angles";
import { displaceRegionXZ, worldDelta } from "@/engine/foundation/world/world-space";
import { gateRequest } from "./travel";

export function plankReport( gid: number, target: number ) {
	const frame = gateRequest( { kind: "travel-gate", gid, type: 2, target } );
	frame.payload[4] = 0xec;
	return frame;
}
export const BOARD_BOAT = 0xfffffffd;
export const PASSENGER_OPCODE = 0x3fec;
export const FLEET_OPCODE = 0x3fef;
type Member = Pick<DeckState, "x" | "z" | "facing" | "walking"> & { gid: number; };
export interface Vessel {
	gid: number;
	name: string;
	pose: Pose;
	board?: boolean;
	crew: Member[];
	yaw: number;
}

/*
================
deckReport
================
*/
export function deckReport( gid: number, deck: DeckState ) {
	const angle = Math.round( deck.facing * 128 / Math.PI ) & 255;
	const target = (Math.round( deck.x ) + 64) | ((Math.round( deck.z ) + 200) << 8) | (angle << 17) |
		(deck.walking ? 1 << 25 : 0);
	const frame = gateRequest( { kind: "travel-gate", gid, type: 2, target } );
	frame.payload[4] = 0xed;
	return frame;
}

/*
================
createFleet

Approach the most recent snapshot without extrapolating past a stopped
ship. Interpolate through sector edges in one coordinate system.
================
*/
export function createFleet() {
	let ships: Vessel[] = [], goals: Vessel[] = [], last = 0;
	const decoder = new TextDecoder();
	function receive( payload: Uint8Array ) {
		const data = new DataView( payload.buffer, payload.byteOffset, payload.byteLength );
		let at = 0;
		function short() {
			const value = data.getUint16( at, true );
			at += 2;
			return value;
		}
		function gid() {
			const value = data.getUint32( at, true );
			at += 4;
			return value;
		}
		function coordinate() {
			const value = data.getFloat32( at, true );
			at += 4;
			if ( !Number.isFinite( value ) ) throw Error( "Invalid fleet pose" );
			return value;
		}
		const rows: Omit<Vessel, "yaw">[] = [];
		for ( let n = short(); n > 0; n-- ) {
			const id = gid(), size = short();
			const name = decoder.decode( payload.subarray( at, at + size ) );
			at += size;
			const pose = { regionId: short(), x: coordinate(), y: coordinate(), z: coordinate(), angle: short() };
			const flags = short(), crew: Member[] = [];
			for ( let j = flags & 32767; j > 0; j-- ) {
				const member = gid(), x = short() << 16 >> 16, z = short() << 16 >> 16, state = short();
				crew.push( { gid: member, x, z, facing: (state & 255) * Math.PI / 128, walking: !!(state & 256) } );
			}
			rows.push( { gid: id, name, pose, board: !!(flags & 32768), crew } );
		}
		if ( at !== payload.byteLength ) throw Error( "Invalid fleet payload" );
		goals = rows.map( row => ({ ...row, yaw: characterHeadingYaw( row.pose.angle ) }) );
		ships = goals.map( goal => ships.find( s => s.gid === goal.gid ) ?? goal );
	}
	function step( now: number ) {
		if ( !goals.length ) return false;
		const dt = Math.max( 0, Math.min( .2, (now - last) / 1000 ) );
		last = now;
		const t = Math.min( 1, dt * 12 );
		ships = goals.map( ( goal, index ) => {
			const prev = ships[index]!;
			if ( prev === goal ) return goal;
			const [dx, dz] = worldDelta( prev.pose, goal.pose );
			if ( Math.hypot( dx, dz ) > 250 ) return goal;
			const angle = goal.yaw - prev.yaw;
			const yaw = prev.yaw +
				Math.max( -1.1 * dt, Math.min( 1.1 * dt, Math.atan2( Math.sin( angle ), Math.cos( angle ) ) ) );
			const pose = { ...goal.pose, ...displaceRegionXZ( prev.pose, dx * t, dz * t ) };
			const crew = goal.crew.map( member => {
				const old = prev.crew.find( m => m.gid === member.gid );
				if ( !old ) return member;
				return { ...member, x: old.x + (member.x - old.x) * t, z: old.z + (member.z - old.z) * t };
			} );
			return { ...goal, pose, yaw, crew };
		} );
		return true;
	}
	return {
		receive,
		step,
		// Reflect the confirmed transfer immediately in both interpolation
		// buffers so the local deck never renders alongside a second hull.
		transfer( gid: number, captain: number, pose: Pose, spot?: Pick<DeckState, "x" | "z"> ) {
			const update = ( s: Vessel ) => {
				const crew = s.crew.filter( m => m.gid !== gid );
				if ( s.gid !== captain ) return crew.length === s.crew.length ? s : { ...s, crew };
				crew.push( { gid, x: spot?.x ?? 20, z: spot?.z ?? -48, walking: false, facing: 0 } );
				return { ...s, pose, yaw: characterHeadingYaw( pose.angle ), board: false, crew };
			};
			goals = goals.map( update );
			ships = ships.map( update );
		},
		snapshot: () => ships,
		clear() {
			ships = [];
			goals = [];
			last = 0;
		}
	};
}
