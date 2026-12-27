/*
===========================================================================

materialVariants.mjs - a character's material slots and their paths

The character material section names up to five BMT slots, each with its
own identity and texture path.

  861B00 -> 8E7D10 -> 87B260 -> A9E310 -> A3C880 selects a BMT slot, not an
  animation set. Keep the authored slot identities intact.

===========================================================================
*/
import { parseJmxResourceBsr } from "../world/objects/formats.mjs";

// The authored BMT slots are 0..4; anything else is a broken section.
const SLOT_MAX = 4;

/*
================
characterMaterialVariants

The section's slot id to its path, in authored order. A slot outside the
authored range or said twice is a broken character, never a quiet guess.
================
*/
export function characterMaterialVariants( buffer, source ) {
	const { setIds, paths } = parseJmxResourceBsr( buffer, source ).materialSection;
	const result = new Map();
	for ( let i = 0; i < setIds.length; i++ ) {
		const id = setIds[i];
		if ( !Number.isInteger( id ) || id < 0 || id > SLOT_MAX || result.has( id ) ) {
			throw Error( `Invalid character material slot ${id}: ${source}` );
		}
		result.set( id, paths[i] );
	}
	return result;
}
