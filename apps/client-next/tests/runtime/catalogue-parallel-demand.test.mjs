/*
===========================================================================

catalogue-parallel-demand.test.mjs - the first frames demand the catalogues together

#4767: the viewer and the leaderboard showed nothing for ~25 s because
the character owner requested its eight catalogue manifests strictly
one at a time: the next pack-member read started only after the
previous manifest was admitted, so eight sequential round trips (each
a worker load, pack-index read, prefix, header, block fetch and hash)
stood between the first frame and the first model. The owner now
demands the whole set up front on the asset owner's shared slots and
admits the results in the published order; this test pins the demand
side on the invented scene: the first frame alone starts more than one
catalogue read, and every catalogue is requested within the first
three frames, long before the one-at-a-time chain could have admitted
its way there. Admission order itself is the catalogue's contract and
is covered by the scene and admission suites.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), "../../../.." );
const { sceneSession, sceneSources } = await import( "../helpers/presentation-scene.mjs" );
const { createPresentationHarness } = await import( "../../tools/perf/presentation/harness.mjs" );
const { createPresentationCatalog } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );

// The demanded set, read from the catalogue owner itself so this test
// follows the published order instead of copying it.
const CATALOGUES = createPresentationCatalog( {
	resources: { accepted() {}, rejected() {} },
	sounds: { catalog() {} },
	referenceAppearances: { setReferences() {}, skin: () => undefined, get: () => undefined }
} ).manifests;

/*
================
catalogueRequests

One frame's recorded asset requests, narrowed to the catalogue paths
among them (a frame also asks for models and skill data).
================
*/
function catalogueRequests( out ) {
	const urls = (out.requests ?? []).map( request => String( request[0] ) );
	return CATALOGUES.filter( catalogue => urls.some( url => url.includes( catalogue ) ) );
}

test("the first frames demand the whole catalogue set together, not one admission at a time", async () => {
	const sources = sceneSources();
	const harness = await createPresentationHarness( ROOT, sceneSession( 1 ), {
		source: pathname => sources.get( pathname ) ?? null
	} );
	try {
		// The session's first frames may carry no entities yet; watch the
		// first eight and judge from the first frame that demands any
		// catalogue at all.
		const frames = [];
		for ( let frame = 0; frame < 8; frame++ ) frames.push( catalogueRequests( harness.step( frame ) ) );
		const firstFrame = frames.findIndex( requests => requests.length > 0 );
		assert.ok( firstFrame >= 0, "no frame demanded a catalogue" );
		const first = frames[firstFrame];
		// The one-at-a-time chain started exactly one catalogue read in
		// its first demanding frame; parallel demand starts several (the
		// shared load slots cap how many, not this test).
		assert.ok(
			first.length >= 2,
			`first demanding frame started ${first.length} catalogue reads (${
				first.join( ", " )
			}); parallel demand starts more than one`
		);
		const demanded = new Set( first );
		for ( let frame = firstFrame + 1; frame <= firstFrame + 3 && frame < frames.length; frame++ ) {
			for ( const catalogue of frames[frame] ) demanded.add( catalogue );
		}
		// Within four demanding frames every catalogue has been
		// requested: the reads pipeline on the slots (sharing them with
		// the first model loads) instead of waiting for eight sequential
		// admissions (the old chain had requested four by this point).
		assert.deepEqual( [ ...demanded ].sort(), [ ...CATALOGUES ].sort() );
	} finally {
		harness.dispose();
	}
});
