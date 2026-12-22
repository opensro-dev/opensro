/*
===========================================================================

presentation-ids.ts - local actor identities for a composed presentation

Wire GIDs are unsigned. Local actors use negative safe integers so the two
sets of identities stay distinct.

===========================================================================
*/

/*
================
createPresentationIds

Share one allocator across the presentation so a reset never reuses an ID.
================
*/
export function createPresentationIds(): () => number {
	let next = 0;
	return () => {
		if ( next <= Number.MIN_SAFE_INTEGER ) throw Error( "Presentation actor identity exhausted" );
		return --next;
	};
}
