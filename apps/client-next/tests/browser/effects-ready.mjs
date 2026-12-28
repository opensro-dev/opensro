/*
===========================================================================

effects-ready.mjs - waits until a renderer can draw particle effects

The renderer reports "running" before its particle passes are built: they
build in the background (particle-graphs.ts), and an effect drawn before
then shows nothing. A browser test that reads an effect's pixels waits here
first, or it compares two empty pictures.

A page loads this module with
	const { effectsReady } = await import( "/tests/browser/effects-ready.mjs" );

===========================================================================
*/

// How long the build may take: about 4 s on a desktop GPU, longer on a
// software one.
const EFFECTS_BUILD_TIMEOUT_MS = 30000;

/*
================
effectsReady

Resolves once renderer's particle passes are built. Throws when the
renderer fails first, or when the build outlasts the timeout.
================
*/
export async function effectsReady( renderer ) {
	const deadline = performance.now() + EFFECTS_BUILD_TIMEOUT_MS;
	while ( !renderer.adapterFacts()?.particleGraphs?.graphsReady ) {
		if ( renderer.error() ) throw Error( renderer.error() );
		if ( performance.now() > deadline ) throw Error( "The particle passes did not build in time" );
		await new Promise( requestAnimationFrame );
	}
}
