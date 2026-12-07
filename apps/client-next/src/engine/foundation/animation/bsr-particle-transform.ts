/*
===========================================================================

bsr-particle-transform.ts - a "bsr" attachment's particle placement

Owns how a BSR-attached emitter (the SOX and equipment glows on a weapon
socket, AEC870/AEC910 -> AEC1F0) is placed from its holder: the native
matrix steps, its key ranges (AE0380), and the same placement as one right
factor of the holder's matrix, which a GPU socket job composes from this
frame's bone (attachment-jobs.ts).

===========================================================================
*/
import { multiply } from "@/engine/foundation/math/pose-math";
import { identity } from "@/engine/foundation/rendering/world-math";

// A matrix's floats, its translation's first float and the floats a
// result's scale reaches (the rotation and scale columns, not translation).
const MATRIX_FLOATS = 16;
const TRANSLATION_AT = 12;
const SCALED_FLOATS = 12;
// The basis columns an attachment reads (x, y, z), and the rows of each.
const BASIS_COLUMNS = 3;
/*
================
BsrAttachment

What a "bsr" placement reads of an actor's attachment (CharacterActor
attachment): a root or socket holder, its offset, the emitter's captured
scale and an optional rotation.
================
*/
/*
================
Turn

A placement's optional rotation and the scratch its step writes.
================
*/
interface Turn {
	rotation: Float32Array | undefined;
	readonly turned: Float32Array;
}

export interface BsrAttachment {
	readonly root?: boolean;
	readonly offset: readonly [number, number, number];
	readonly modelScale?: number;
	readonly rotation?: Float32Array;
}

/** AD05F0. Native row-vector matrix storage is also the column-vector storage
 * of its transpose. Keep this result in native coordinates until the adapter. */
export function bsrParticleRotation( angles: readonly [number, number, number] ): Float32Array {
	if ( !angles.every( Number.isFinite ) ) throw Error( "Invalid BSR particle rotation" );
	const [x, y, z] = angles.map( Math.fround ), f = Math.fround;
	const cx = f( Math.cos( x! ) ),
		sx = f( Math.sin( x! ) ),
		cy = f( Math.cos( y! ) ),
		sy = f( Math.sin( y! ) ),
		cz = f( Math.cos( z! ) ),
		sz = f( Math.sin( z! ) );
	const a = f( sy * cx ), b = f( sy * sx );
	return new Float32Array( [
		cy * cz,
		-cy * sz,
		-sy,
		0,
		cx * sz - b * cz,
		b * sz + cx * cz,
		-sx * cy,
		0,
		a * cz + sx * sz,
		sx * cz - a * sz,
		cy * cx,
		0,
		0,
		0,
		0,
		1
	] );
}

/*
================
resetIdentity
================
*/
function resetIdentity( out: Float32Array ): Float32Array {
	out.fill( 0 );
	out[0] =
		out[5] =
		out[10] =
		out[15] =
			1;
	return out;
}

/*
================
placeLocal

The root local matrix: identity with vector3C scaled by scale (its y twice,
as AEC1F0 does).
================
*/
function placeLocal( local: Float32Array, offset: readonly [number, number, number], scale: number ): Float32Array {
	local[TRANSLATION_AT] = Math.fround( offset[0] * scale );
	local[TRANSLATION_AT + 1] = Math.fround( Math.fround( offset[1] * scale ) * scale );
	local[TRANSLATION_AT + 2] = Math.fround( offset[2] * scale );
	return local;
}

/*
================
compose

world x local into out, then the optional rotation applied to its basis
with the translation kept (turned is the rotation's scratch). out aliases
none of the inputs.
================
*/
function compose( out: Float32Array, world: Float32Array, local: Float32Array, turn: Turn ): Float32Array {
	multiply( world, local, out );
	if ( !turn.rotation ) return out;
	const x = out[TRANSLATION_AT]!, y = out[TRANSLATION_AT + 1]!, z = out[TRANSLATION_AT + 2]!;
	out[TRANSLATION_AT] = out[TRANSLATION_AT + 1] = out[TRANSLATION_AT + 2] = 0;
	multiply( out, turn.rotation, turn.turned );
	out.set( turn.turned );
	out[TRANSLATION_AT] = x;
	out[TRANSLATION_AT + 1] = y;
	out[TRANSLATION_AT + 2] = z;
	return out;
}

/*
================
validTransform
================
*/
function validTransform(
	world: Float32Array,
	bone: Float32Array | null,
	offset: readonly [number, number, number],
	scale: number,
	rotation?: Float32Array
): boolean {
	if ( world.length !== MATRIX_FLOATS || bone && bone.length !== MATRIX_FLOATS ) return false;
	if ( rotation && rotation.length !== MATRIX_FLOATS ) return false;
	return Number.isFinite( scale ) && offset.every( Number.isFinite );
}

/*
================
bsrParticleTransform

AEC870/AEC910 -> AEC1F0. Inputs and output are native matrix storage;
coordinate conversion belongs to the presentation adapter, exactly once.
Bone matrices already own bone translation; vector3C applies only at root.
================
*/
export function bsrParticleTransform(
	world: Float32Array,
	bone: Float32Array | null,
	offset: readonly [number, number, number],
	scale: number,
	rotation?: Float32Array
): { matrix: Float32Array<ArrayBuffer>; scale: number; } {
	if ( !validTransform( world, bone, offset, scale, rotation ) ) throw Error( "Invalid BSR particle transform" );
	const local = bone ?? placeLocal( identity(), offset, scale ), matrix = new Float32Array( MATRIX_FLOATS );
	compose( matrix, world, local, { rotation, turned: new Float32Array( MATRIX_FLOATS ) } );
	return { matrix, scale: Math.fround( scale ) };
}

/** AE0380 performs lower_bound(previous) through lower_bound(current).
 * A key exactly at current remains pending for the next advancing range. */
export function bsrParticleRange( keys: readonly number[], previous: number, current: number ): readonly number[] {
	if ( !Number.isInteger( previous ) || !Number.isInteger( current ) || previous < 0 || current < previous ) {
		throw Error( "Invalid BSR particle cursor range" );
	}
	const out: number[] = [];
	for ( let i = 0; i < keys.length; i++ ) if ( keys[i]! >= previous && keys[i]! < current ) out.push( i );
	return out;
}

/*
================
holderBasis

The holder's matrix (the parent, or parent x socket) into base, divided by
the holder's scale, with the import adapter's mirrored columns negated: x
and z at the root, z at a socket.
================
*/
function holderBasis( base: Float32Array, parent: Float32Array, socket: Float32Array, root: boolean ): Float32Array {
	if ( root ) base.set( parent );
	else multiply( parent, socket, base );
	return base;
}

/*
================
unscaleBasis
================
*/
function unscaleBasis( base: Float32Array, root: boolean, ownerScale: number ): Float32Array {
	for ( let c = 0; c < BASIS_COLUMNS; c++ ) {
		const sign = (root ? c === 0 || c === 2 : c === 2) ? -1 : 1;
		for ( let r = 0; r < BASIS_COLUMNS; r++ ) base[c * 4 + r] = base[c * 4 + r]! / ownerScale * sign;
	}
	return base;
}

/*
================
createBsrAttachments

The "bsr" attachment placement with its scratch (one placement at a time,
none retained), so a frame's attached emitters allocate nothing.
================
*/
export function createBsrAttachments() {
	const base = new Float32Array( MATRIX_FLOATS ), world = new Float32Array( MATRIX_FLOATS );
	const local = new Float32Array( MATRIX_FLOATS ), offset: [number, number, number] = [ 0, 0, 0 ];
	const turn: Turn = { rotation: undefined, turned: new Float32Array( MATRIX_FLOATS ) };

	/*
	================
	place

	Adapter for the port's imported body/socket bases, written into out
	(none of the inputs). EFP programs retain native coordinates; unlike
	GLB vertices they have not been Z-flipped. The emitter's captured scale
	(modelScale, else the holder's) stays distinct from the holder's later
	scale.
	================
	*/
	function place(
		out: Float32Array,
		parent: Float32Array,
		socket: Float32Array,
		attachment: BsrAttachment,
		ownerScale: number
	): Float32Array {
		if ( !Number.isFinite( ownerScale ) || ownerScale <= 0 ) throw Error( "Invalid BSR holder scale" );
		const root = !!attachment.root, scale = attachment.modelScale ?? ownerScale, from = attachment.offset;
		unscaleBasis( holderBasis( base, parent, socket, root ), root, ownerScale );
		offset[0] = from[0];
		offset[1] = from[1];
		offset[2] = -from[2];
		const held = root ? base : resetIdentity( world ), bone = root ? null : base;
		if ( !validTransform( held, bone, offset, scale, attachment.rotation ) ) {
			throw Error( "Invalid BSR particle transform" );
		}
		turn.rotation = attachment.rotation;
		compose( out, held, bone ?? placeLocal( resetIdentity( local ), offset, scale ), turn );
		for ( let n = 0; n < SCALED_FLOATS; n++ ) out[n] = out[n]! * scale;
		return out;
	}

	/*
	================
	factor

	place as a right factor of the holder's matrix, written into out: place(
	parent, socket ) is ( parent x socket ) x factor at a socket and parent x
	factor at the root, so a GPU socket job (attachment-jobs.ts) composes it
	from this frame's bone. Every step of place after the holder's matrix
	is linear in it: the unscale and mirror, the root's offset, the rotation
	(translation kept) and the emitter's scale (basis only).
	================
	*/
	function factor( out: Float32Array, attachment: BsrAttachment, ownerScale: number ): Float32Array {
		if ( !Number.isFinite( ownerScale ) || ownerScale <= 0 ) throw Error( "Invalid BSR holder scale" );
		const root = !!attachment.root, scale = attachment.modelScale ?? ownerScale, from = attachment.offset;
		unscaleBasis( resetIdentity( base ), root, ownerScale );
		offset[0] = from[0];
		offset[1] = from[1];
		offset[2] = -from[2];
		if ( !validTransform( base, null, offset, scale, attachment.rotation ) ) {
			throw Error( "Invalid BSR particle transform" );
		}
		turn.rotation = attachment.rotation;
		compose( out, base, root ? placeLocal( resetIdentity( local ), offset, scale ) : resetIdentity( local ), turn );
		for ( let n = 0; n < SCALED_FLOATS; n++ ) out[n] = out[n]! * scale;
		return out;
	}

	return { place, factor };
}

export type BsrAttachments = ReturnType<typeof createBsrAttachments>;
