/*
===========================================================================

npc-manifest-admission.test.mjs - the catalog joins v9 reference rows

The NPC manifest stores one bake per BSR (resources) and a slim row per
reference (models). Admission must give every reference its resource with
its own fields over it, and must refuse a row whose BSR is absent.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createPresentationCatalog } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );

const MANIFEST = "/assets/npc/manifest.json";
const TIGER_BSR = "res/mob/china/tiger.bsr";

/*
================
catalogFixture
================
*/
function catalogFixture() {
	const accepted = [], rejected = [];
	const referenceAppearances = { setReferences() {}, skin: () => undefined, get: () => undefined };
	const published = createPresentationCatalog( {
		resources: {
			accepted: path => accepted.push( path ),
			rejected: ( path, error ) => rejected.push( { path, error } )
		},
		sounds: { catalog() {} },
		referenceAppearances
	} );
	return { published, accepted, rejected };
}

/*
================
admit
================
*/
function admit( published, manifest ) {
	published.admit( { path: MANIFEST, buffer: new TextEncoder().encode( JSON.stringify( manifest ) ).buffer } );
}

test("every reference of one BSR resolves its resource under its own fields", () => {
	const { published, accepted, rejected } = catalogFixture();
	admit( published, {
		format: "sro-mission-npc-models",
		version: 9,
		resources: {
			[TIGER_BSR]: { glb: "/assets/npc/mob/china/tiger.glb", clips: [ "stand", "walk" ] }
		},
		models: {
			MOB_CH_TIGER: { codename: "MOB_CH_TIGER", refObjId: 1, kind: "monster", bsr: TIGER_BSR, scalePercent: 100 },
			MOB_CH_TIGER_CLON: {
				codename: "MOB_CH_TIGER_CLON",
				refObjId: 2,
				kind: "monster",
				bsr: TIGER_BSR,
				scalePercent: 80
			}
		}
	} );
	assert.deepEqual( rejected, [] );
	assert.deepEqual( accepted, [ MANIFEST ] );
	const tiger = defined( published.catalog.get( 1 ) ), clone = defined( published.catalog.get( 2 ) );
	assert.equal( tiger.glb, "/assets/npc/mob/china/tiger.glb" );
	assert.equal( clone.glb, tiger.glb );
	assert.deepEqual( clone.clips, [ "stand", "walk" ] );
	assert.equal( clone.scalePercent, 80 );
	assert.equal( clone.codename, "MOB_CH_TIGER_CLON" );
});

test("the references of one BSR share what is read from it", () => {
	const { published, rejected } = catalogFixture();
	const row = ( refObjId, bsr ) => ({ codename: `MOB_${refObjId}`, refObjId, kind: "monster", bsr });
	const resource = name => ({
		glb: `/assets/npc/${name}.glb`,
		clips: [ "stand" ],
		animationStates: { stand: { durationMs: 100 } },
		animationBindings: [ { set: "default", stateId: 1, clip: "stand" } ],
		modifierSets: [],
		particleModifiers: []
	});
	admit( published, {
		format: "sro-mission-npc-models",
		version: 9,
		resources: { [TIGER_BSR]: resource( "tiger" ), "res/mob/fox.bsr": resource( "fox" ) },
		models: { A: row( 1, TIGER_BSR ), B: row( 2, TIGER_BSR ), C: row( 3, "res/mob/fox.bsr" ) }
	} );
	assert.deepEqual( rejected, [] );
	const [tiger, clone, fox] = [ 1, 2, 3 ].map( id => defined( published.catalog.get( id ) ) );
	const planes = [
		"clipFacts",
		"animationStates",
		"modifierBindings",
		"modifierSelectors",
		"ambientParticles",
		"animationParticles",
		"animationParticlePaths"
	];
	for ( const plane of planes ) {
		assert.ok( tiger[plane], plane );
		assert.equal( clone[plane], tiger[plane], `${plane} is read once` );
		assert.notEqual( fox[plane], tiger[plane], `${plane} is the BSR's own` );
	}
	assert.deepEqual( clone.modifierBindings, [ { set: "default", state: 1, clip: "stand" } ] );
	assert.equal( clone.animationStates?.stand?.durationMs, 100 );
});

test("a reference whose BSR has no resource rejects the manifest", () => {
	const { published, accepted, rejected } = catalogFixture();
	admit( published, {
		format: "sro-mission-npc-models",
		version: 9,
		resources: {},
		models: { MOB_LOST: { codename: "MOB_LOST", refObjId: 3, kind: "monster", bsr: "res/mob/lost.bsr" } }
	} );
	assert.deepEqual( accepted, [] );
	assert.equal( rejected.length, 1 );
	assert.match( String( rejected[0].error ), /Missing model resource/ );
	assert.equal( published.catalog.get( 3 ), undefined );
});

test("the STR and INT copies of a unique wear their base's model", () => {
	// SRO_STR_INT_UNIQUES: the copies are synthetic references with no row of
	// their own; the catalog aliases them to the base (server ids 5001000+).
	const { published, rejected } = catalogFixture();
	admit( published, {
		format: "sro-mission-npc-models",
		version: 9,
		resources: {
			[TIGER_BSR]: { glb: "/assets/npc/mob/china/tiger.glb", clips: [ "stand", "walk" ] }
		},
		models: {
			MOB_CH_TIGERWOMAN: {
				codename: "MOB_CH_TIGERWOMAN",
				refObjId: 1954,
				kind: "monster",
				bsr: TIGER_BSR,
				scalePercent: 100
			},
			MOB_SD_SETH: {
				codename: "MOB_SD_SETH",
				refObjId: 50850,
				kind: "monster",
				bsr: TIGER_BSR,
				scalePercent: 100
			},
			MOB_ARABIA_MAD_GENERAL: {
				codename: "MOB_ARABIA_MAD_GENERAL",
				refObjId: 51435,
				kind: "monster",
				bsr: TIGER_BSR,
				scalePercent: 100
			}
		}
	} );
	assert.deepEqual( rejected, [] );
	// The server's test holds the same ids for Seth and the last boss
	// (strint_uniques_test.go).
	for (
		const [copy, baseId] of [
			[ 5001000, 1954 ],
			[ 5001001, 1954 ],
			[ 5001040, 50850 ],
			[ 5001057, 51435 ]
		]
	) {
		const base = defined( published.catalog.get( baseId ) );
		const row = defined( published.catalog.get( copy ) );
		assert.equal( row.refObjId, copy );
		assert.equal( row.glb, base.glb );
		assert.equal( row.clips, base.clips );
	}
	// A copy whose base is absent keeps no row of its own.
	const { published: withoutBase } = catalogFixture();
	admit( withoutBase, { format: "sro-mission-npc-models", version: 9, resources: {}, models: {} } );
	assert.equal( withoutBase.catalog.get( 5001000 ), undefined );
});

/*
================
transportManifest

A one-row manifest: a transport under its own id and .bsr.
================
*/
function transportManifest( codename, refObjId, glb ) {
	const bsr = `res/cos/${codename.toLowerCase()}.bsr`;
	return {
		format: "sro-mission-npc-models",
		version: 9,
		resources: { [bsr]: { glb, clips: [ "stand", "walk", "run" ] } },
		models: { [codename]: { codename, refObjId, kind: "cos", bsr, scalePercent: 100 } }
	};
}

test("a mount whose model no client ships wears the model of its kind", () => {
	// [codename, base id, the ids that borrow it]: characterdata enables the
	// borrowers and the mall sells them, but Data.pk2 holds no .bsr for them.
	/** @type {[string, number, number[]][]} */
	const lent = [
		[ "COS_T_DONKEY", 2183, [ 2190 ] ],
		[ "COS_T_CAMEL1", 2187, [ 2194 ] ],
		[ "COS_T_CAMEL2", 2188, [ 2195 ] ],
		[ "COS_T_CAMEL3", 2189, [ 2196 ] ],
		[ "COS_T_DHORSE1", 3912, [ 3913, 3914 ] ],
		[ "COS_T_COW1", 3915, [ 3916, 3917 ] ],
		[ "COS_C_DHORSE1", 3918, [ 3919, 3920 ] ]
	];
	for ( const [codename, base, borrowers] of lent ) {
		const { published, rejected } = catalogFixture();
		admit( published, transportManifest( codename, base, `/assets/npc/cos/${codename.toLowerCase()}.glb` ) );
		assert.deepEqual( rejected, [] );
		const row = defined( published.catalog.get( base ) );
		assert.deepEqual( [ ...published.catalog.keys() ], [ base, ...borrowers ] );
		for ( const id of borrowers ) assert.deepEqual( published.catalog.get( id ), { ...row, refObjId: id } );
	}
});

test("a mount the build does publish keeps its own model", () => {
	const { published, rejected } = catalogFixture();
	admit( published, transportManifest( "COS_T_COW1", 3915, "/assets/npc/cos/t_cow1.glb" ) );
	admit( published, transportManifest( "COS_T_COW2", 3916, "/assets/npc/cos/t_cow2.glb" ) );
	assert.deepEqual( rejected, [] );
	assert.equal( published.catalog.get( 3916 )?.glb, "/assets/npc/cos/t_cow2.glb" );
	assert.equal( published.catalog.get( 3917 )?.glb, "/assets/npc/cos/t_cow1.glb" );
});
