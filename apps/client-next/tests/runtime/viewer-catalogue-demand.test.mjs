/*
===========================================================================

viewer-catalogue-demand.test.mjs - a viewer subject downloads only its catalogues

#5237: the viewer (and the leaderboard on it) admitted all eight
presentation catalogues (~21.9 MB of JSON) before one monster could
draw, though a lone monster resolves from its model and motion
catalogues alone and a dressed look from the roster, the mission item
rows and the motions. The presentation built for the viewer now admits
only its subject's demanded subset, in the published order, so every
completeness gate (bodies, equipment, the viewer's own knows) reads
"the demanded set is in" instead of "everything is in". The world
client passes no demand and admits the full set, unchanged.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { entity, model } from "../helpers/presentation-fixture.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

/*
================
load
================
*/
async function load( entry ) {
	return import( sourceFileUrl( entry ).href );
}
const { createCharacterPresentation, viewerCatalogueDemand } = await load(
	"src/engine/runtime/characters/characters.ts"
);
const { createPresentationCatalog, PRESENTATION_MANIFESTS } = await load(
	"src/engine/runtime/characters/presentation-catalog.ts"
);
const { createCharacters } = await load( "src/engine/runtime/renderer/characters/characters.ts" );
const { createPresentationRandom } = await load( "src/engine/runtime/random/random.ts" );

const CATALOGUES = [
	"/assets/char/roster.json",
	"/assets/npc/manifest.json",
	"/assets/data/missionPresentation.json",
	"/assets/audio/effectsound.json",
	"/assets/anim/manifest.json",
	"/assets/itemdrop/manifest.json",
	"/assets/data/skillAudioData.json",
	"/assets/data/characterActionData.json"
];

/*
================
demandFixture

A presentation over fake assets that answer at once, recording every
requested URL. The payloads are the character-presentation suite's:
every catalogue path serves the two NPC rows, the animation manifest
serves none.
================
*/
function demandFixture( demand ) {
	let id = 0;
	const jobs = new Map(), requested = [];
	const row = i => ({ refObjId: i, codename: "NPC_" + i, glb: "/assets/" + i + ".glb", clips: [ "stand" ] });
	const assets = {
		available: () => 4,
		/*
		================
		request
		================
		*/
		request( url, limit, decode ) {
			jobs.set( ++id, { url, decode } );
			requested.push( url );
			return id;
		},
		/*
		================
		cancel
		================
		*/
		cancel( id ) {
			jobs.delete( id );
		},
		/*
		================
		take
		================
		*/
		take( id ) {
			const job = jobs.get( id );
			jobs.delete( id );
			if ( !job ) return null;
			if ( job.decode === "effects" ) return { kind: "effects", catalog: {} };
			if ( job.decode === "character" ) return { kind: "character", model: model(), images: [] };
			return {
				kind: "bytes",
				buffer: new TextEncoder().encode( JSON.stringify(
					job.url.includes( "skillfx" ) ?
						{ format: "sro-skill-stage-models", models: {} } :
						job.url.includes( "/anim/" ) ?
						{ models: {} } :
						{ models: [ row( 1 ), row( 2 ) ] }
				) ).buffer
			};
		}
	};
	const c = createCharacters(),
		p = createCharacterPresentation( {
			assets,
			renderer: {
				// No view: every character stays awake (presentation-view.ts).
				presentationView: () => null,
				presentationCamera: () => null,
				setCharacterModel: c.model,
				setCharacterAssembly: c.assembly,
				setCharacterActors: c.actors,
				retainCharacterModels: c.retain
			},
			origin: "http://localhost",
			play: () => {},
			random: createPresentationRandom( 1 ),
			catalogueDemand: demand
		} );
	const catalogues = () =>
		CATALOGUES.filter(
			path => requested.some( url => url.endsWith( path ) )
		);
	const step = seconds => p.step( [ entity( 1 ) ], null, seconds );
	return { c, p, requested, catalogues, step };
}

test("a viewer monster admits only its model and motion catalogues, then draws", () => {
	const f = demandFixture( viewerCatalogueDemand( "monster" ) );
	try {
		for ( let i = 0; i < 12; i++ ) f.step( i / 10 );
		assert.deepEqual(
			f.catalogues(),
			[ "/assets/npc/manifest.json", "/assets/anim/manifest.json" ],
			"the monster demanded more than its two catalogues"
		);
		assert.equal( f.c.stats().actors, 1, "the monster never drew" );
		assert.equal( f.p.error(), null );
	} finally {
		f.p.dispose();
		f.c.dispose( null, null );
	}
});

test("a viewer look admits the roster, mission and motion catalogues only", () => {
	const f = demandFixture( viewerCatalogueDemand( "look" ) );
	try {
		for ( let i = 0; i < 12; i++ ) f.step( i / 10 );
		assert.deepEqual(
			f.catalogues(),
			[
				"/assets/char/roster.json",
				"/assets/data/missionPresentation.json",
				"/assets/anim/manifest.json"
			],
			"the look demanded beyond its three catalogues"
		);
	} finally {
		f.p.dispose();
		f.c.dispose( null, null );
	}
});

test("a demanded subset keeps the published order and refuses an unpublished name", () => {
	const owners = {
		resources: { accepted() {}, rejected() {} },
		sounds: { catalog() {} },
		referenceAppearances: { setReferences() {} }
	};
	const subset = createPresentationCatalog( owners, [
		"/assets/anim/manifest.json",
		"/assets/npc/manifest.json"
	] );
	assert.deepEqual(
		subset.manifests,
		[ "/assets/npc/manifest.json", "/assets/anim/manifest.json" ]
	);
	assert.equal( createPresentationCatalog( owners ).manifests.length, PRESENTATION_MANIFESTS.length );
	assert.throws(
		() => createPresentationCatalog( owners, [ "/assets/nope.json" ] ),
		/unpublished manifest/
	);
});
