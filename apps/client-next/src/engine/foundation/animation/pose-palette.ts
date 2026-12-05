/*
===========================================================================

pose-palette.ts - a pose's skin palettes: body volume and inverse binds

Owns what turns settled global matrices into skinning matrices. AB6B20
scales the radial (Y and Z) rows of a joint's global matrix by the body
volume's bone scale, then multiplies the inverse bind; children and
sockets keep the unscaled matrix, so only skinning reads a palette.

A whole palette is cached per binding and revision; the revision advances
when settled matrices or the body volume change. A palette asked for some
entries (a cloth step) is written entry by entry with the bytes of the
whole palette and leaves the cache alone.

===========================================================================
*/
import type { CharacterModel, CharacterPrimitive } from "@/engine/contracts/character";
import { multiplyDisjoint as multiply } from "@/engine/foundation/math/pose-math";
import { paletteBindings } from "./palette-bindings";
import { bodyBoneScale } from "./body-shape";

// The radial (Y and Z) rows of a global matrix that body volume scales.
const RADIAL_WORDS = [ 4, 5, 6, 8, 9, 10 ] as const;
// Floats in a 4x4 matrix.
const MATRIX_FLOATS = 16;

type CachedPalette = { version: number; data: Float32Array; };
/*
================
MatrixAt

A 4x4 matrix's place: its array and first float. The caller keeps one
and refills it, so a read-back palette allocates nothing.
================
*/
export type MatrixAt = { data: Float32Array; at: number; };

/*
================
createPosePalette

globals are the skeleton's settled model-space matrices (pose-skeleton.ts).
================
*/
export function createPosePalette( model: CharacterModel, globals: readonly Float32Array[] ) {
	const bindings = paletteBindings( model );
	const thickness = new Float32Array( model.nodes.length ).fill( 1 ), radial = new Float32Array( MATRIX_FLOATS );
	const inverseViews = new WeakMap<CharacterPrimitive, Float32Array[]>();
	const cache = new WeakMap<CharacterPrimitive, CachedPalette>();
	let version = 0;

	/*
	================
	views

	primitive's inverse binds, one view a joint.
	================
	*/
	function views( primitive: CharacterPrimitive ): Float32Array[] {
		let found = inverseViews.get( primitive );
		if ( found ) return found;
		found = Array.from(
			primitive.joints,
			( _, i ) => primitive.inverseBind.subarray( i * MATRIX_FLOATS, ( i + 1 ) * MATRIX_FLOATS )
		);
		inverseViews.set( primitive, found );
		return found;
	}

	/*
	================
	entry

	The palette entry of joint, whose inverse bind is view, into out at at.
	================
	*/
	function entry( joint: number, view: Float32Array, out: Float32Array, at: number ) {
		const factor = thickness[joint]!;
		let matrix = globals[joint]!;
		if ( factor !== 1 ) {
			radial.set( matrix );
			for ( const n of RADIAL_WORDS ) radial[n]! *= factor;
			matrix = radial;
		}
		multiply( matrix, view, out, at );
	}

	/*
	================
	entryFrom

	entry with joint's global matrix read from bone instead of the
	skeleton (a GPU bone read back, gpu-sockets.ts), into target.
	================
	*/
	function entryFrom( joint: number, bone: MatrixAt, view: Float32Array, target: MatrixAt ) {
		const factor = thickness[joint]!;
		for ( let n = 0; n < MATRIX_FLOATS; n++ ) radial[n] = bone.data[bone.at + n]!;
		if ( factor !== 1 ) {
			for ( const n of RADIAL_WORDS ) radial[n]! *= factor;
		}
		multiply( radial, view, target.data, target.at );
	}

	/*
	================
	cached

	primitive's whole palette at the current revision.
	================
	*/
	function cached( primitive: CharacterPrimitive ): Float32Array {
		let palette = cache.get( primitive );
		if ( !palette ) {
			palette = { version: -1, data: new Float32Array( primitive.joints.length * MATRIX_FLOATS ) };
			cache.set( primitive, palette );
		}
		if ( palette.version === version ) return palette.data;
		const inverse = views( primitive );
		for ( let i = 0; i < primitive.joints.length; i++ ) {
			entry( primitive.joints[i]!, inverse[i]!, palette.data, i * MATRIX_FLOATS );
		}
		palette.version = version;
		return palette.data;
	}

	return {
		/*
		================
		bind

		The primitive whose joints a palette of primitive reads.
		================
		*/
		bind: ( primitive: CharacterPrimitive ): CharacterPrimitive => bindings.get( primitive ) ?? primitive,
		/*
		================
		invalidate

		Settled matrices changed: every cached palette is stale.
		================
		*/
		invalidate() {
			version++;
		},
		/*
		================
		setBody

		The bone scales of body volume index for a male or female body.
		================
		*/
		setBody( index: number, female: boolean ) {
			version++;
			for ( let i = 0; i < model.nodes.length; i++ ) {
				thickness[i] = bodyBoneScale( model.nodes[i]!.name, index, female );
			}
		},
		/*
		================
		writeEntries

		Entries entries (ascending indices) of bound's palette into out at
		offset; the rest of out is left as it was.
		================
		*/
		writeEntries( bound: CharacterPrimitive, out: Float32Array, offset: number, entries: Int32Array ) {
			const inverse = views( bound );
			for ( let k = 0; k < entries.length; k++ ) {
				const i = entries[k]!;
				entry( bound.joints[i]!, inverse[i]!, out, offset + i * MATRIX_FLOATS );
			}
		},
		/*
		================
		writeWhole
		================
		*/
		writeWhole( bound: CharacterPrimitive, out: Float32Array, offset: number ) {
			out.set( cached( bound ), offset );
		},
		/*
		================
		writeFrom

		bound's entry i from the global matrix bone, into target (entryFrom);
		the cache is left alone.
		================
		*/
		writeFrom( bound: CharacterPrimitive, i: number, bone: MatrixAt, target: MatrixAt ) {
			entryFrom( bound.joints[i]!, bone, views( bound )[i]!, target );
		}
	};
}

export type PosePalette = ReturnType<typeof createPosePalette>;
