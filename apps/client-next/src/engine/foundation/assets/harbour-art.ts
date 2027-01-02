/*
===========================================================================
harbour-art.ts - packaged models, animation samples and surface colour.
A failed read leaves the existing proxy visible until a later retry.
===========================================================================
*/
export function harbourBytes( file: string ) {
	return fetch( "/assets/" + file + ".bin", { cache: "no-cache" } ).then( response => {
		if ( !response.ok ) throw Error( file + " HTTP " + response.status );
		return response.arrayBuffer();
	} );
}
export function harbourSurface() {
	return fetch( "/assets/black-gull-surfaces.png" ).then( r => r.blob() ).then( b => createImageBitmap( b ) );
}
export function retryHarbourArt( reset: () => void, delay: number ) {
	setTimeout( reset, delay );
}
