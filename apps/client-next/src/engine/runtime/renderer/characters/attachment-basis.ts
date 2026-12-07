/*
===========================================================================

attachment-basis.ts - the matrix steps of an actor's placement (8D6880)

Owns the pure basis arithmetic the placement composes: the import
adapter's column flips, the native holder matrix and its offset, a fixed
facing, the producer's effect rotation and basis, and the same steps as
right factors for a GPU socket job. Every function reads its inputs and
writes only the matrix it is given or returns; none keeps state.

An imported model's space is Ry(PI) of native (exportGlb convPos mirrors
Z, the loader's __gltf_left_handed__ root adds Sx), so its root is
placement x Ry(PI) and a named socket is Ry(PI) x bone x Sz.

===========================================================================
*/
import type { CharacterActor } from "@/engine/contracts/character";
import type { Radians } from "@/engine/foundation/math/angles";
import { multiply } from "@/engine/foundation/math/pose-math";
import { hypot3 } from "@/engine/foundation/math/hypot";
import { identity, nativeModelOffset, placement } from "@/engine/foundation/rendering/world-math";

// A 4x4 column-major matrix: its floats, a column's stride, the basis size,
// and where the translation starts.
export const MATRIX_FLOATS = 16;
const COLUMN = 4;
const BASIS = 3;
export const TRANSLATION = 12;
// The basis axes, as column and row indices.
const AXIS_X = 0;
const AXIS_Y = 1;
const AXIS_Z = 2;
// A rider's socket on its mount when the attachment names no bone.
export const SADDLE_BONE = "saddle";
// The columns an imported model's Ry(PI) flips (X and Z), the one a named
// socket's trailing Sz flips, and the rider's saddle flip (X).
export const RY_PI_COLUMNS = [ AXIS_X, AXIS_Z ] as const;
export const SZ_COLUMNS = [ AXIS_Z ] as const;
export const SADDLE_COLUMNS = [ AXIS_X ] as const;
// The plane (first and second basis column) each effect axis turns: z
// turns x toward y, y turns x toward z, x turns y toward z.
const EFFECT_PLANES = {
	z: [ AXIS_X, AXIS_Y ],
	y: [ AXIS_X, AXIS_Z ],
	x: [ AXIS_Y, AXIS_Z ]
} as const;

export type Attachment = NonNullable<CharacterActor["attachment"]>;
export type EffectRotation = NonNullable<CharacterActor["effectRotation"]>;

/*
================
columnFlip

The right factor that negates columns' basis words: matrix x columnFlip
is negateColumns( matrix, columns ).
================
*/
export function columnFlip( columns: readonly number[] ): Float32Array {
	const factor = identity();
	for ( const c of columns ) factor[c * COLUMN + c] = -1;
	return factor;
}

/*
================
resetIdentity

out as the identity matrix.
================
*/
function resetIdentity( out: Float32Array ): Float32Array {
	out.fill( 0 );
	for ( let c = 0; c < COLUMN; c++ ) out[c * COLUMN + c] = 1;
	return out;
}

/*
================
scaleFactor

The right factor of a uniform basis scale (translation kept), in out.
================
*/
export function scaleFactor( scale: number, out: Float32Array ): Float32Array {
	out.fill( 0 );
	for ( let c = 0; c < BASIS; c++ ) out[c * COLUMN + c] = scale;
	out[MATRIX_FLOATS - 1] = 1;
	return out;
}

/*
================
offsetFactor

The right factor that moves a matrix along its own basis by offset, in
out: matrix x offsetFactor is offsetAlongBasis( matrix, offset ).
================
*/
export function offsetFactor( offset: readonly number[], out: Float32Array ): Float32Array {
	resetIdentity( out );
	for ( let n = 0; n < BASIS; n++ ) out[TRANSLATION + n] = offset[n]!;
	return out;
}

/*
================
effectTurn

The producer's single-axis effect rotation as a local matrix, in out.
================
*/
function effectTurn( rotation: EffectRotation, out: Float32Array ): Float32Array {
	const [a, b] = EFFECT_PLANES[rotation.axis];
	const c = Math.fround( Math.cos( rotation.angle ) ), s = Math.fround( Math.sin( rotation.angle ) );
	resetIdentity( out );
	out[a * COLUMN + a] = c;
	out[a * COLUMN + b] = s;
	out[b * COLUMN + a] = -s;
	out[b * COLUMN + b] = c;
	return out;
}

/*
================
effectFactor

The producer's single-axis effect rotation as a right factor, in out.
================
*/
export function effectFactor( rotation: EffectRotation, out: Float32Array ): Float32Array {
	return effectTurn( rotation, out );
}

/*
================
rotatedEffect

matrix x the producer's single-axis effect rotation, as a new matrix
(turn is the local rotation's scratch).
================
*/
export function rotatedEffect( matrix: Float32Array, rotation: EffectRotation, turn: Float32Array ): Float32Array {
	const out = new Float32Array( MATRIX_FLOATS );
	multiply( matrix, effectTurn( rotation, turn ), out );
	return out;
}

/*
================
element

Row r of column c of a column-major 4x4 matrix.
================
*/
function element( m: ArrayLike<number>, c: number, r: number ): number {
	return m[c * COLUMN + r]!;
}

/*
================
determinant3

The determinant of a column-major 4x4 matrix's upper 3x3 (its basis),
expanded along its first row.
================
*/
export function determinant3( m: ArrayLike<number> ) {
	const xx = element( m, AXIS_X, AXIS_X ), xy = element( m, AXIS_X, AXIS_Y ), xz = element( m, AXIS_X, AXIS_Z );
	const yx = element( m, AXIS_Y, AXIS_X ), yy = element( m, AXIS_Y, AXIS_Y ), yz = element( m, AXIS_Y, AXIS_Z );
	const zx = element( m, AXIS_Z, AXIS_X ), zy = element( m, AXIS_Z, AXIS_Y ), zz = element( m, AXIS_Z, AXIS_Z );
	return xx * (yy * zz - zy * yz) - yx * (xy * zz - zy * xz) + zx * (xy * yz - yy * xz);
}

/*
================
facedMatrix

The owner matrix with its rotation replaced by a yaw (placement's axes),
keeping each basis column's length and the translation.
================
*/
export function facedMatrix( owner: Float32Array, yaw: Radians ): Float32Array {
	const faced = placement( 0, 0, owner[TRANSLATION]!, owner[TRANSLATION + 1]!, owner[TRANSLATION + 2]!, yaw );
	for ( let c = 0; c < BASIS; c++ ) {
		const at = c * COLUMN, length = hypot3( owner[at]!, owner[at + 1]!, owner[at + 2]! );
		for ( let n = 0; n < BASIS; n++ ) faced[at + n] = faced[at + n]! * length;
	}
	return faced;
}

/*
================
negateColumns

Negates the basis words of columns of matrix.
================
*/
export function negateColumns( matrix: Float32Array, columns: readonly number[] ) {
	for ( const c of columns ) {
		for ( let n = 0; n < BASIS; n++ ) matrix[c * COLUMN + n] = -matrix[c * COLUMN + n]!;
	}
}

/*
================
clearRotation

An identity basis over matrix, its position kept.
================
*/
function clearRotation( matrix: Float32Array ) {
	for ( let c = 0; c < BASIS; c++ ) {
		for ( let n = 0; n < BASIS; n++ ) matrix[c * COLUMN + n] = c === n ? 1 : 0;
	}
}

/*
================
unitColumn

Column c of parent as a unit vector times scale into axes; a zero column
stays zero.
================
*/
function unitColumn( parent: Float32Array, c: number, scale: number, axes: Float32Array ) {
	const size = hypot3( parent[c * COLUMN]!, parent[c * COLUMN + 1]!, parent[c * COLUMN + 2]! );
	if ( !size ) return;
	for ( let n = 0; n < BASIS; n++ ) axes[c * COLUMN + n] = parent[c * COLUMN + n]! / size * scale;
}

/*
================
nativeAttachmentOffset

Turns matrix (parent x socket) into the 8D6880 holder matrix in native
space, then adds the attachment offset rotated by the holder matrix (axes
is its scratch, TRANSLATION floats).
================
*/
export function nativeAttachmentOffset(
	matrix: Float32Array,
	parent: Float32Array,
	attachment: Attachment,
	scale: number,
	axes: Float32Array
) {
	// Undo the Ry(PI) for a root, the trailing Sz for a bone. An .efp
	// program draws native coordinates through this matrix as is; an
	// imported mesh takes Ry(PI) once more after the authored rotation
	// (actor-transforms.ts transformFor).
	negateColumns( matrix, attachment.root ? RY_PI_COLUMNS : SZ_COLUMNS );
	// 8D6AFF: binding +0x08 == 0 (an '@Bone' token) writes an identity
	// rotation over bone x root and keeps the position.
	if ( attachment.keepRotation === false && !attachment.root ) clearRotation( matrix );
	// 8D6880 rotates the offset by the holder matrix, separately from bone
	// orientation, using character height scale C0.
	axes.fill( 0 );
	for ( let c = 0; c < BASIS; c++ ) unitColumn( parent, c, scale, axes );
	const delta = nativeModelOffset( axes, attachment.offset );
	for ( let n = 0; n < BASIS; n++ ) matrix[TRANSLATION + n]! += delta[n]!;
}

/*
================
offsetAlongBasis

Moves matrix's translation by offset along its own basis.
================
*/
export function offsetAlongBasis( matrix: Float32Array, offset: readonly number[] ) {
	const [x, y, z] = offset;
	for ( let n = 0; n < BASIS; n++ ) {
		matrix[TRANSLATION + n]! += matrix[n]! * x! + matrix[COLUMN + n]! * y! + matrix[2 * COLUMN + n]! * z!;
	}
}

/*
================
normalizeBasis

Each basis column of matrix at unit length; a zero column stays zero.
================
*/
export function normalizeBasis( matrix: Float32Array ) {
	for ( let c = 0; c < BASIS; c++ ) unitColumn( matrix, c, 1, matrix );
}

/*
================
setBasis

matrix's basis replaced by the producer's column-major 3x3 basis.
================
*/
export function setBasis( matrix: Float32Array, basis: ArrayLike<number> ) {
	for ( let c = 0; c < BASIS; c++ ) {
		for ( let r = 0; r < BASIS; r++ ) matrix[c * COLUMN + r] = basis[c * BASIS + r]!;
	}
}

/*
================
scaleBasis

matrix's basis columns (not its translation) times scale.
================
*/
export function scaleBasis( matrix: Float32Array, scale: number ) {
	for ( let n = 0; n < TRANSLATION; n++ ) matrix[n] = matrix[n]! * scale;
}
