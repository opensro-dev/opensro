/*
===========================================================================

character-heading.test.mjs - tests for characters.ts

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";

const { createCharacters } = await import(
	sourceFileUrl( "src/engine/runtime/renderer/characters/characters.ts" ).href
);
const identity = () => new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
test("character instance rotation converts native headings to radians", () => {
	const characters = createCharacters();
	let uploaded;
	characters.model( "fixture", {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		clips: [],
		images: [],
		primitives: [ {
			name: "mesh",
			node: 0,
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: new Float32Array( 9 ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform: identity()
			}
		} ]
	}, [] );
	const gpu = geometryFake( {
		upload( data ) {
			uploaded = data;
			return {};
		},
		updateInstances( draw, instances ) {
			uploaded = { ...uploaded, instances };
			return draw;
		}
	} );
	for ( const angle of [ 0, 16384, 32768, 49151, 65535 ] ) {
		characters.actors( [ {
			gid: 1,
			model: "fixture",
			pose: { regionId: 2, x: 10, y: 20, z: 30, yaw: angle / 65535 * 2 * Math.PI },
			clip: "",
			time: 0,
			loop: true,
			scale: 1
		} ] );
		characters.prepare( gpu, {
			upload() {
				return {};
			},
			release() {}
		}, 1 );
		const yaw = angle / 65535 * 2 * Math.PI;
		assert.ok( Math.abs( defined( uploaded ).instances[0] - Math.cos( yaw ) ) < 1e-6 );
		assert.ok( Math.abs( defined( uploaded ).instances[8] - Math.sin( yaw ) ) < 1e-6 );
		assert.equal( defined( uploaded ).instances[12], 1930 );
	}
	characters.dispose( gpu, null );
});

test("a rider whose vehicle has no drawn row stands on its own placement", () => {
	const characters = createCharacters();
	let uploaded;
	characters.model( "fixture", {
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		clips: [],
		images: [],
		primitives: [ {
			name: "mesh",
			node: 0,
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: new Float32Array( 9 ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform: identity()
			}
		} ]
	}, [] );
	const gpu = geometryFake( {
		upload( data ) {
			uploaded = data;
			return {};
		},
		updateInstances( draw, instances ) {
			uploaded = { ...uploaded, instances };
			return draw;
		}
	} );
	// 777F60 binds the ride before the vehicle (gid 99) has spawned or loaded.
	characters.actors( [ {
		gid: 1,
		model: "fixture",
		mountedOn: 99,
		pose: { regionId: 2, x: 10, y: 20, z: 30, yaw: 0 },
		clip: "",
		time: 0,
		loop: true,
		scale: 1
	} ] );
	characters.prepare( gpu, {
		upload() {
			return {};
		},
		release() {}
	}, 1 );
	assert.equal( defined( uploaded ).instances[12], 1930, "drawn at its own x, not hidden" );
	characters.dispose( gpu, null );
});

test("fading characters draw back-to-front by view-space depth", () => {
	const characters = createCharacters();
	for ( const name of [ "near", "far" ] ) {
		characters.model( name, {
			nodes: [ {
				name: "root",
				parent: -1,
				translation: [ 0, 0, 0 ],
				rotation: [ 0, 0, 0, 1 ],
				scale: [ 1, 1, 1 ]
			} ],
			clips: [],
			images: [],
			primitives: [ {
				name: "mesh",
				node: 0,
				joints: [ 0 ],
				inverseBind: identity(),
				image: -1,
				geometry: {
					positions: new Float32Array( 9 ),
					indices: new Uint32Array( [ 0, 1, 2 ] ),
					transform: identity()
				}
			} ]
		}, [] );
	}
	const gpu = geometryFake( {
		upload( data ) {
			return { z: data.instances[14] };
		},
		updateInstances( draw, instances ) {
			draw.z = instances[14];
			return draw;
		}
	} );
	characters.actors( [
		{
			gid: 1,
			model: "near",
			pose: { regionId: 1, x: 0, y: 0, z: 20, yaw: 0 },
			clip: "",
			time: 0,
			loop: true,
			scale: 1,
			opacity: 0.5
		},
		{
			gid: 2,
			model: "far",
			pose: { regionId: 1, x: 0, y: 0, z: 80, yaw: 0 },
			clip: "",
			time: 0,
			loop: true,
			scale: 1,
			opacity: 0.5
		}
	] );
	// View-projection matrix where clip = (x, y, 0, z), keeping both actors in frustum with w = z.
	const vp = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0 ] );
	const prepared = characters.prepare(
		gpu,
		{
			upload() {
				return {};
			},
			release() {}
		},
		1,
		vp
	);
	assert.deepEqual(
		prepared.map( d => d.z ),
		[ 80, 20 ]
	);
	characters.dispose( gpu, null );
});

test("groups draw opaque first, then fading, then blended and effect programs back to front, each tier from its own model", () => {
	const FX = "/assets/effects/programs.json#fx";
	const model = blend => ({
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		clips: [],
		images: [],
		primitives: [ {
			name: "mesh",
			node: 0,
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: new Float32Array( 9 ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform: identity(),
				material: { color: [ 1, 1, 1, 1 ], ambient: [ 1, 1, 1 ], alphaCutoff: 0, blend, doubleSided: true }
			}
		} ]
	});
	const characters = createCharacters();
	for ( const id of [ "opaque", "fade", FX ] ) characters.model( id, model( false ), [] );
	// Borrowed, so its catalog can be extended in place below.
	const glass = model( true );
	characters.borrowModel( "glass", glass, [] );
	const gpu = geometryFake( {
		upload( data ) {
			return { z: data.instances[14] };
		},
		updateInstances( draw, instances ) {
			draw.z = instances[14];
			return draw;
		}
	} );
	const images = {
		upload() {
			return {};
		},
		release() {}
	};
	const actor = ( gid, id, z, opacity = 1 ) => ({
		gid,
		model: id,
		pose: { regionId: 1, x: 0, y: 0, z, yaw: 0 },
		clip: "",
		time: 0,
		loop: true,
		scale: 1,
		opacity
	});
	// Listed against the expected order, so a tier read from the wrong
	// model or lost moves a group.
	const crowd = [ actor( 1, FX, 60 ), actor( 2, "glass", 20 ), actor( 3, "fade", 30, .5 ), actor( 4, "opaque", 10 ) ];
	// clip = (x, y, 0, z): every actor in the frustum with w = z.
	const vp = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0 ] );
	const order = rows => {
		characters.actors( rows );
		return characters.prepare( gpu, images, 1, vp ).map( d => d.z );
	};
	assert.deepEqual( order( crowd ), [ 10, 30, 60, 20 ] );
	// A catalog extension builds a new plan; the tier stays blended.
	characters.extendBorrowedAnimations( "glass", { ...glass, clips: [] } );
	assert.deepEqual( order( crowd ), [ 10, 30, 60, 20 ] );
	// Retired and admitted again under its id as an opaque model, the
	// group draws with the opaque tier in list order.
	characters.retain( [ "opaque", "fade", FX ] );
	order( crowd.filter( row => row.model !== "glass" ) );
	assert.equal( characters.hasModel( "glass" ), false );
	characters.model( "glass", model( false ), [] );
	assert.deepEqual( order( crowd ), [ 20, 10, 30, 60 ] );
	characters.dispose( gpu, null );
});

/*
================
world owner

The HUD portrait and the dolls prepare their own owners on the world's
geometry at time 0, after the world. Clocking the GPU there reset the
world's clocked layers to 0 every frame (a walk ramping in weighed
nothing: the T-pose), and publishing their scenes overwrote the world's
actor table records (the player vanished with the inventory open).
================
*/
test("only the world's character owner clocks the GPU and publishes actors; a portrait owner leaves both", () => {
	const clocks = [], published = [], images = { upload: () => ({}), release() {} };
	const gpu = geometryFake( {
		prepareGpuBones: () => true,
		clockGpuBones: seconds => clocks.push( seconds ),
		publishActors: update => published.push( update )
	} );
	const world = createCharacters(), portrait = createCharacters( undefined, { world: false } );
	world.prepare( gpu, images, 0, undefined, false, 12.5 );
	portrait.prepare( gpu, images, 0, undefined, true, 0 );
	assert.deepEqual( clocks, [ 12.5 ], "the portrait leaves the world's clock" );
	assert.equal( published.length, 1, "the portrait leaves the world's actor table" );
	world.dispose( gpu, null );
	portrait.dispose( gpu, null );
});
