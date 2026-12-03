/*
===========================================================================

renderer-row.mjs - whether two renderer rows are the same input

The presentation-due tests (tests/runtime/presentation-due.test.mjs and
presentation-due-scene.test.mjs) run the presentation twice and demand
both runs publish the same renderer rows every frame. This is that one
comparison, by the crowd capture's rules (tools/perf/core/crowd-capture.mjs
encodeCrowdValue): -0 is not 0, a Float32Array compares by its values,
an own key holding undefined reads as an absent one, and a value the
capture could not encode - a function, a symbol, a bigint, a non-finite
number, or an object that is not plain data - is refused, so a row that
gains one fails loudly instead of comparing by identity. Compared in
place rather than encoded and stringified: encoding the rows of every
frame was most of the scene test's time (#3756).

===========================================================================
*/
// The nesting past which a row is refused, as the crowd capture refuses it.
const MAX_ROW_DEPTH = 64;

/*
================
clockShaped

Whether a source differs from the row's previous source only in its
clocks (time, layers, model animation): every other field the same value
or the same object, a spine aim (a new object on every rebuild,
spine-aim.ts) the same by value. This was the renderer's own inference
until #4751 deleted it (actor-snapshots.ts): producers now republish
their last actor with a clock entry instead of building such a copy, and
the presentation-due tests audit that they do.
================
*/
export function clockShaped( source, previous ) {
	if ( previous === undefined ) return false;
	const aim = source.boneRotation, lastAim = previous.boneRotation;
	const sameAim = aim === lastAim ||
		!!aim && !!lastAim && aim.bone === lastAim.bone &&
			aim.rotation[0] === lastAim.rotation[0] && aim.rotation[1] === lastAim.rotation[1] &&
			aim.rotation[2] === lastAim.rotation[2] && aim.rotation[3] === lastAim.rotation[3];
	return source.animationLod === previous.animationLod && source.deferredParticle === previous.deferredParticle &&
		source.holderVisible === previous.holderVisible && source.modifierId === previous.modifierId &&
		source.groundItem === previous.groundItem && source.dungeonBlock === previous.dungeonBlock &&
		source.previewClip === previous.previewClip && source.gid === previous.gid &&
		source.model === previous.model && source.clip === previous.clip && source.loop === previous.loop &&
		source.scale === previous.scale && source.shadowSize === previous.shadowSize &&
		source.shadowAttachment === previous.shadowAttachment && source.blindable === previous.blindable &&
		source.blindableCompanion === previous.blindableCompanion &&
		source.drawGeometry === previous.drawGeometry && source.height === previous.height &&
		source.pickable === previous.pickable && source.pickWhenFiltered === previous.pickWhenFiltered &&
		source.pickOwner === previous.pickOwner && source.bodyVolume === previous.bodyVolume &&
		source.opacity === previous.opacity && source.effectEntity === previous.effectEntity &&
		source.mountedOn === previous.mountedOn && source.emissionEnd === previous.emissionEnd &&
		source.pose === previous.pose && source.attachment === previous.attachment &&
		source.effectBasis === previous.effectBasis && source.effectRotation === previous.effectRotation &&
		source.pointLight === previous.pointLight && source.bloodEffects === previous.bloodEffects &&
		source.materialTint === previous.materialTint && source.heightFactor === previous.heightFactor &&
		source.effectBaseScale === previous.effectBaseScale &&
		source.absoluteEffectScale === previous.absoluteEffectScale &&
		source.effectAnchor === previous.effectAnchor && sameAim;
}

/*
================
definedKeys

A plain object's own keys that hold a value. An own key holding undefined
reads as an absent one (no renderer reader enumerates a row's keys): the
one difference the two owners' attachment paths may leave, an in-place copy
writing every optional field.
================
*/
function definedKeys( value ) {
	return Object.keys( value ).filter( key => value[key] !== undefined );
}

/*
================
sameRow
================
*/
export function sameRow( a, b, depth = 0 ) {
	if ( depth > MAX_ROW_DEPTH ) throw Error( "Renderer row nesting limit" );
	if (
		typeof a === "function" || typeof a === "symbol" || typeof a === "bigint" ||
		typeof b === "function" || typeof b === "symbol" || typeof b === "bigint"
	) {
		throw Error( "Unsupported renderer row value" );
	}
	if ( typeof a === "number" || typeof b === "number" ) {
		if ( typeof a === "number" && !Number.isFinite( a ) || typeof b === "number" && !Number.isFinite( b ) ) {
			throw Error( "Non-finite renderer row value" );
		}
		return Object.is( a, b );
	}
	if ( a === null || b === null || typeof a !== "object" || typeof b !== "object" ) return a === b;
	if ( a instanceof Float32Array || b instanceof Float32Array ) {
		if ( !(a instanceof Float32Array && b instanceof Float32Array) || a.length !== b.length ) return false;
		for ( let i = 0; i < a.length; i++ ) {
			if ( !sameRow( a[i], b[i], depth + 1 ) ) return false;
		}
		return true;
	}
	if ( Array.isArray( a ) || Array.isArray( b ) ) {
		if ( !(Array.isArray( a ) && Array.isArray( b )) || a.length !== b.length ) return false;
		for ( let i = 0; i < a.length; i++ ) {
			if ( !sameRow( a[i], b[i], depth + 1 ) ) return false;
		}
		return true;
	}
	for ( const value of [ a, b ] ) {
		if ( ![ Object.prototype, null ].includes( Object.getPrototypeOf( value ) ) ) {
			throw Error( "Unsupported renderer row object" );
		}
	}
	const keys = definedKeys( a );
	if ( keys.length !== definedKeys( b ).length ) return false;
	for ( const key of keys ) {
		if ( !Object.hasOwn( b, key ) || !sameRow( a[key], b[key], depth + 1 ) ) return false;
	}
	return true;
}
