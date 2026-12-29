/*
===========================================================================

equipmentSources.mjs - which native resources an item wears, and which fire

Pure rules over an equipment record and a parsed BSR: the resources one
item puts on one body, whether a worn resource is its own animated handle,
and the two ModDataParticle set kinds. They sit apart from the particle
build so the resource audit (cap110_asset_dependencies.mjs), whose kept
outcomes are keyed on its module closure, holds parsers only (ops #625).

===========================================================================
*/

// The item TypeID3 of a weapon, and the TypeID4 classes worn as a pair or
// with a female resource.
export const WEAPON_TYPE = 6;
const DUAL_WEAPON_TYPES = new Set( [ 9, 13 ] );
export const HARP_TYPE = 14;
// ModDataParticle set kind of the always-on ambient set (model-particles.ts).
export const AMBIENT_MODIFIER_KIND = 2;
// The animation-keyed set: stateId is the animation state that fires it.
export const ANIMATION_MODIFIER_KIND = 1;
// Where the archive keeps the characters' own skeletons.
const BODY_SKELETON = /^prim[\\/]skel[\\/]char[\\/]/i;

/*
================
isAnimatedHandle

A worn resource with its own skeleton AND animation is drawn as its own
animated handle (buildEquipmentVisuals animatedEquipmentEntry,
itemAttachments buildAuxiliarySet). Only such a handle has animation
states of its own, so only it can fire kind-1 particle sets.

It need not name a socket: without one it stands at the body's root, as the
Demon Shaitan accessory's wings do. A resource without a socket on a
character's skeleton is a body model (the Berserk suits), which its wearer's
own motion moves.
================
*/
export function isAnimatedHandle( bsr ) {
	if ( !bsr.skeletonPath || !bsr.animationPaths.length ) return false;
	return !!bsr.skeletonAttachBone || !BODY_SKELETON.test( bsr.skeletonPath );
}

/*
================
equipmentSources

The native resources of one item on one body: 870040 pairs EU axes and
daggers, and a female harp uses its authored _f resource.
================
*/
export function equipmentSources( record, female ) {
	const model = record.resolvedModel;
	if ( !model ) return [];
	if ( record.tid[2] === WEAPON_TYPE && DUAL_WEAPON_TYPES.has( record.tid[3] ) ) {
		return [ model.replace( /\.bsr$/, "_r.bsr" ), model.replace( /\.bsr$/, "_l.bsr" ) ];
	}
	if ( record.tid[2] === WEAPON_TYPE && record.tid[3] === HARP_TYPE && female ) {
		return [ model.replace( /\.bsr$/, "_f.bsr" ) ];
	}
	return [ model ];
}
