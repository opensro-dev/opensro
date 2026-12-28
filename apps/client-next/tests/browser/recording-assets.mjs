/*
===========================================================================

recording-assets.mjs - the game's own asset owner, with its requests recorded

Runs in the page. A UI test that starts its own createUi needs an asset
owner. Nine tests carried a copy of a hand-written one, which decoded every
picture as PNG and stopped working when pictures became native textures.
This one is the game's, so it reads what the game reads.

===========================================================================
*/

/*
================
createRecordingAssets

features are the renderer's texture formats (renderer.textureFeatures());
no image loads before the owner has them. pending() counts the requests
whose result has not been taken. While held() is true no result is handed
out.
================
*/
export async function createRecordingAssets( features, held = () => false ) {
	const { createAssets } = await import( "/src/engine/runtime/assets/assets.ts" );
	const owner = createAssets(), requests = [], open = new Set();
	owner.textureFeatures( features );

	/*
	================
	request
	================
	*/
	function request( url, ...rest ) {
		const id = owner.request( url, ...rest );
		requests.push( url );
		open.add( id );
		return id;
	}

	/*
	================
	take
	================
	*/
	function take( id ) {
		if ( held() ) return null;
		const result = owner.take( id );
		if ( result ) open.delete( id );
		return result;
	}

	/*
	================
	cancel
	================
	*/
	function cancel( id ) {
		open.delete( id );
		owner.cancel( id );
	}

	return { assets: { ...owner, request, take, cancel }, requests, pending: () => open.size };
}
