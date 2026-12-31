/*
===========================================================================

downloadWatch.mjs - follows a browser's downloads from start to counted

A download is pending from its request until its size is known, or until it
failed. Quiet therefore means nothing is under way, however slow a download
is, and a download that could not be counted is kept with its reason instead
of being left out.

===========================================================================
*/

/*
================
watchDownloads

context emits Playwright's request events. Only paths under prefix count.
================
*/
export function watchDownloads( context, prefix, now = Date.now ) {
	const downloads = { prefix, now, pending: new Set(), finished: [], failed: [], last: now() };
	context.on( "request", request => {
		if ( !pathnameOf( request ).startsWith( prefix ) ) return;
		downloads.pending.add( request );
		downloads.last = now();
	} );
	context.on( "requestfinished", request => count( downloads, request ) );
	context.on( "requestfailed", request => {
		settle( downloads, request, downloads.failed, { reason: request.failure()?.errorText ?? "unknown" } );
	} );
	return downloads;
}

/*
================
count
================
*/
async function count( downloads, request ) {
	try {
		const { responseBodySize } = await request.sizes();
		settle( downloads, request, downloads.finished, { bytes: responseBodySize } );
	} catch ( error ) {
		settle( downloads, request, downloads.failed, { reason: `size unknown: ${error.message}` } );
	}
}

/*
================
settle

Moves a pending download to its list. A request that was never pending is
outside the prefix, or began before the watch.
================
*/
function settle( downloads, request, list, outcome ) {
	if ( !downloads.pending.delete( request ) ) return;
	list.push( { pathname: pathnameOf( request ), ...outcome } );
	downloads.last = downloads.now();
}

/*
================
downloadsQuiet

Nothing is pending, and nothing started or ended for quietMs.
================
*/
export function downloadsQuiet( downloads, quietMs ) {
	return downloads.pending.size === 0 && downloads.now() - downloads.last >= quietMs;
}

/*
================
pendingPaths
================
*/
export function pendingPaths( downloads ) {
	return [ ...downloads.pending ].map( pathnameOf );
}

/*
================
pathnameOf
================
*/
function pathnameOf( request ) {
	return new URL( request.url() ).pathname;
}
