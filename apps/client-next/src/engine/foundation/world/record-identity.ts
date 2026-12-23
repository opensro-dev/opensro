/*
===========================================================================

record-identity.ts - structural equality, and identity kept for unchanged parts

The main thread's world receives every entity update as a fresh clone
from the simulation worker, so an unchanged equipment list or appearance
state arrives as a new object each time. Retained work keyed by identity
(the presentation's appearance and motion stamps, presentation-due.ts)
then ran again for every moving entity on every update. keepUnchanged
gives a new record the previous record's objects wherever the values are
equal, once, where the update arrives.

sameValue is the structural equality both this module and the renderer's
portrait snapshot use.

===========================================================================
*/
// An entity's motion: where it is drawn (the presentation rewrites these on
// its per-frame copy of a mover, presentation-events.ts), when its pose was
// sampled, and its movement state. A character's appearance resolve, and
// every lookup it hands the entity to (appearance-lookup.ts), reads none of
// them, so records that differ only here are the same appearance input
// (presentation-due.ts sameAppearanceEntity).
export const ENTITY_MOTION_FIELDS = {
	regionId: true,
	x: true,
	y: true,
	z: true,
	heading: true,
	poseAtMs: true,
	moving: true,
	movementPath: true,
	movementRevision: true,
	movementMode: true,
	seatedGait: true
} as const;
// An entity's pose sample: where it stands and faces, and when that was
// sampled. The presentation redraws these every frame (presentation-events.ts
// copies a mover at its drawn pose), and a retained motion decision takes
// them again each frame (actor-motion.ts reuse reads logicalPose and the
// drawn pose), so records that differ only here are the same motion input.
export const ENTITY_POSE_FIELDS = {
	regionId: true,
	x: true,
	y: true,
	z: true,
	heading: true,
	poseAtMs: true
} as const;

/*
================
sameView

Equal typed arrays: the same kind, length and elements.
================
*/
function sameView( a: ArrayBufferView, b: ArrayBufferView ): boolean {
	if ( a.constructor !== b.constructor ) return false;
	const x = a as unknown as ArrayLike<number>, y = b as unknown as ArrayLike<number>;
	if ( x.length !== y.length ) return false;
	for ( let i = 0; i < x.length; i++ ) {
		if ( !Object.is( x[i], y[i] ) ) return false;
	}
	return true;
}

/*
================
sameArray

Equal arrays: the same length and structurally equal elements.
================
*/
function sameArray( a: readonly unknown[], b: readonly unknown[] ): boolean {
	if ( a.length !== b.length ) return false;
	for ( let i = 0; i < a.length; i++ ) {
		if ( !sameValue( a[i], b[i] ) ) return false;
	}
	return true;
}

/*
================
sameRecord

Equal plain objects: every defined value of each equal in the other, skip
excepted. A key holding undefined counts as absent.
================
*/
function sameRecord( a: Record<string, unknown>, b: Record<string, unknown>, skip?: ReadonlySet<string> ): boolean {
	let defined = 0;
	for ( const key in a ) {
		if ( !Object.hasOwn( a, key ) || skip?.has( key ) || a[key] === undefined ) continue;
		defined++;
		if ( !sameValue( a[key], b[key] ) ) return false;
	}
	for ( const key in b ) {
		if ( Object.hasOwn( b, key ) && !skip?.has( key ) && b[key] !== undefined ) defined--;
	}
	return defined === 0;
}

/*
================
sameValue

Structural equality of plain data (numbers, strings, arrays, typed arrays,
plain objects). A key holding undefined counts as absent; skip names keys
of the outer object to ignore.
================
*/
export function sameValue( a: unknown, b: unknown, skip?: ReadonlySet<string> ): boolean {
	if ( Object.is( a, b ) ) return true;
	if ( typeof a !== "object" || typeof b !== "object" || a === null || b === null ) return false;
	const views = Number( ArrayBuffer.isView( a ) ) + Number( ArrayBuffer.isView( b ) );
	if ( views === 2 ) return sameView( a as ArrayBufferView, b as ArrayBufferView );
	if ( views === 1 ) return false;
	const arrays = Number( Array.isArray( a ) ) + Number( Array.isArray( b ) );
	if ( arrays === 2 && !skip ) return sameArray( a as unknown[], b as unknown[] );
	if ( arrays === 1 ) return false;
	return sameRecord( a as Record<string, unknown>, b as Record<string, unknown>, skip );
}

/*
================
sameFieldsExcept

Two records with the same keys whose values are identical (Object.is) but
for the keys in skip: the same input to work that reads none of those.
Skip is a set, not a record: the due checks run this per actor per frame,
and membership is the hot operation (the sets are built once from the
field records above by the caller; 510 -> 300 ns per call, 2026-12-08).
================
*/
export function sameFieldsExcept( a: object, b: object, skip: ReadonlySet<string> ): boolean {
	if ( a === b ) return true;
	const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
	// The due checks (presentation-due.ts) run this on every actor every
	// frame; Object.keys built two arrays per call to learn what a
	// for-in walk counts as it goes, and the skip test is a set for the
	// same reason (membership per field, measured above). A key only one
	// record holds is caught by the field counts or by the value read
	// (undefined on the side that lacks it), so the verdict is the same.
	let fields = 0;
	for ( const field in x ) {
		fields++;
		if ( skip.has( field ) ) continue;
		if ( !Object.is( x[field], y[field] ) ) return false;
	}
	let other = 0;
	for ( const field in y ) other++;
	return fields === other;
}

/*
================
keepUnchanged

next, with each object-valued field that equals previous's (sameValue)
replaced by previous's object, so its identity survives the update. A
field that changed keeps next's object. By default next is borrowed.
The host can give up a fresh structured clone to avoid copying it twice.
The caller then freezes the result for all downstream readers.
================
*/
export function keepUnchanged<T extends object>( previous: T | undefined, next: T, takeClone = false ): T {
	const out = (takeClone && !Object.isFrozen( next ) ? next : { ...next }) as Record<string, unknown>;
	if ( !previous ) return out as T;
	const before = previous as Record<string, unknown>;
	for ( const key in out ) {
		const value = out[key];
		if ( typeof value !== "object" || value === null ) continue;
		if ( sameValue( value, before[key] ) ) out[key] = before[key];
	}
	return out as T;
}
