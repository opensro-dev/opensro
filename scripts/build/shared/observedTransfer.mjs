/*
===========================================================================

observedTransfer.mjs - downloaded bytes by pack group

The arithmetic of observe_served_transfer.mjs, apart from the browser so that
a test can hold it.

===========================================================================
*/

// The name a download outside every pack is counted under: the pack index
// and, in a tree that is not packed, loose files.
export const OUTSIDE_PACKS = "outside the packs";

/*
================
observedTransfer

responses are { pathname, bytes } as received, a range read counting its range.
Groups come largest first.
================
*/
export function observedTransfer( manifest, responses ) {
	const owner = new Map(
		manifest.groups.flatMap( group => (group.packs ?? []).map( pack => [ pack.path, group.name ] ) )
	);
	const byGroup = new Map();
	let total = 0;
	for ( const { pathname, bytes } of responses ) {
		const name = owner.get( pathname ) ?? OUTSIDE_PACKS;
		byGroup.set( name, (byGroup.get( name ) ?? 0) + bytes );
		total += bytes;
	}
	const groups = [ ...byGroup ].map( ( [name, bytes] ) => ({ name, bytes }) ).sort( ( a, b ) => b.bytes - a.bytes );
	return { total, requests: responses.length, groups };
}
