/*
===========================================================================

movement-wire.ts - validation of the poses and receipts movement admits

Every pose and movement receipt that reaches the local movement owner
crosses here first. The checks are pure: a malformed value throws before any
owner state changes. Receipts are validated in two steps so a stale
duplicate is dropped by its id before its world is examined.

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import { featuresAt } from "@/engine/foundation/world/plane";
import { REGION_SIZE } from "@/engine/foundation/world/world-space";
import { decodeJsonEnvelope } from "./json-envelope";

/*
================
MovementReceipt

The replacement client's movement acknowledgement envelope.
================
*/
export interface MovementReceipt {
	readonly id: number;
	readonly gid: number;
	readonly accepted: boolean;
	readonly serverTimeMs: number;
	readonly error?: string;
	readonly world: unknown;
}

/*
================
ReceiptWorld

Where the server put the player and, while it walks, the leg it walks.
================
*/
export interface ReceiptWorld {
	readonly spawn: Pose;
	readonly ground?: { readonly pose: Pose; readonly at: number; readonly speed: number; };
	readonly segment?: { readonly from: Pose; readonly startedAtMs: number; readonly arrivesAtMs: number; };
}

/*
================
admitPose

A wire pose inside the coordinate space its region admits: field regions
are 1920-unit cells, dungeon regions (bit 15) a signed 16-bit plane.
================
*/
export function admitPose( value: unknown ): Pose {
	const p = value as Pose;
	if (
		!p || !Number.isInteger( p.regionId ) || p.regionId <= 0 || p.regionId > 65535 ||
		![ p.x, p.y, p.z, p.angle ].every( Number.isFinite ) || (featuresAt( p.regionId ).signedLocalCoordinates ?
			p.x < -32768 || p.x > 32767 || p.z < -32768 || p.z > 32767 :
			p.x < 0 || p.x >= REGION_SIZE || p.z < 0 || p.z >= REGION_SIZE) ||
		p.y < -32768 || p.y > 32767 || p.angle < 0 || p.angle > 65535
	) {
		throw new Error( "Invalid movement pose" );
	}
	return Object.freeze( { ...p } );
}

/*
================
decodeMovementReceipt

The envelope only; its world is admitted by receiptWorld once the receipt
is known to be current.
================
*/
export function decodeMovementReceipt( payload: Uint8Array, expectedGid?: number ): MovementReceipt {
	const r = decodeJsonEnvelope( payload ) as MovementReceipt & {
		v: number;
	};
	if (
		(expectedGid !== undefined && r.gid !== expectedGid) || r.v !== 1 || !Number.isInteger( r.id ) ||
		typeof r.accepted !== "boolean" || !Number.isFinite( r.serverTimeMs )
	) {
		throw new Error( "Invalid movement receipt" );
	}
	return r;
}

/*
================
receiptWorld
================
*/
export function receiptWorld( receipt: MovementReceipt ): ReceiptWorld {
	const world = receipt.world as {
		spawn?: unknown;
		ground?: { pose: unknown; at: number; speed: number; };
		moveSegment?: { from: unknown; startedAtMs: number; arrivesAtMs: number; };
	} | undefined;
	const spawn = admitPose( world?.spawn ), s = world?.moveSegment;
	const ground = world?.ground;
	if (
		ground &&
		(!Number.isFinite( ground.at ) || ground.at > receipt.serverTimeMs || !Number.isFinite( ground.speed ) ||
			ground.speed < 0)
	) {
		throw new Error( "Invalid authoritative ground clock" );
	}
	const acceptedGround = ground ? { pose: admitPose( ground.pose ), at: ground.at, speed: ground.speed } : undefined;
	if ( !s ) return { spawn };
	const from = admitPose( s.from );
	if ( !Number.isFinite( s.startedAtMs ) || !Number.isFinite( s.arrivesAtMs ) || s.arrivesAtMs <= s.startedAtMs ) {
		throw new Error( "Invalid authoritative movement clock" );
	}
	return { spawn, ground: acceptedGround, segment: { from, startedAtMs: s.startedAtMs, arrivesAtMs: s.arrivesAtMs } };
}
