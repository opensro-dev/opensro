/*
===========================================================================

warm-art.ts - which window art stays decoded while its window is shut

The interface keeps every window's art decoded so a window opens at once.
A phone gives a page far less memory, so there the art of the windows a
player seldom opens loads when its window opens; the window waits for it,
as every window waits for art that is not decoded yet.

===========================================================================
*/
// The folders of the Game Guide's pictures and paper, and of the Item Mall
// (the later look's folder ends the same way).
const SELDOM_OPENED = [ "/interface/image/", "/interface/guide/", "/interface/mall/" ] as const;
// A button's hover and press faces are small and wanted the moment it is
// touched, so they stay.
const TOUCHED_FACES = [ "_focus.", "_press." ] as const;

/*
================
staysWarm
================
*/
function staysWarm( path: string ): boolean {
	return TOUCHED_FACES.some( face => path.includes( face ) ) ||
		!SELDOM_OPENED.some( folder => path.includes( folder ) );
}

/*
================
createWarmArt

The warm part of an art list: the list itself on a desktop, and on a phone
the same shorter list for every ask, so a caller may remember it by identity.
================
*/
export function createWarmArt( phone: boolean ) {
	const kept = new WeakMap<readonly string[], readonly string[]>();
	return ( paths: readonly string[] ): readonly string[] => {
		if ( !phone ) return paths;
		let warm = kept.get( paths );
		if ( !warm ) kept.set( paths, warm = paths.filter( staysWarm ) );
		return warm;
	};
}
