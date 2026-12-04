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
// (presentation-due.ts sameAppearanceEntity); keepUnchanged does not compare
// them, as nothing retains work on their identity.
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
	movementMode: true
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
	for ( const key of Object.keys( a ) ) {
		if ( skip?.has( key ) || a[key] === undefined ) continue;
		defined++;
		if ( !sameValue( a[key], b[key] ) ) return false;
	}
	for ( const key of Object.keys( b ) ) {
		if ( !skip?.has( key ) && b[key] !== undefined ) defined--;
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
keepUnchanged

next, with each object-valued field that equals previous's (sameValue)
replaced by previous's object, so its identity survives the update. A
field that changed keeps next's object, and fields in skip are not
compared. Returns a new plain object; the caller freezes it as it froze
next.
================
*/
export function keepUnchanged<T extends object>(
	previous: T | undefined,
	next: T,
	skip: Readonly<Record<string, true>> = {}
): T {
	const out = { ...next } as Record<string, unknown>;
	if ( !previous ) return out as T;
	const before = previous as Record<string, unknown>;
	for ( const key in out ) {
		const value = out[key];
		if ( typeof value !== "object" || value === null || Object.hasOwn( skip, key ) ) continue;
		if ( sameValue( value, before[key] ) ) out[key] = before[key];
	}
	return out as T;
}
