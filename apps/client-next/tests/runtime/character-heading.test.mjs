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
	// Refill a shorter list in a different order. Check that
	// the new depths win and no retired tail survives.
	const close = actor( 1, FX, 15 ), far = actor( 2, "glass", 40 );
	assert.deepEqual( order( [ close, far ] ), [ 40, 15 ] );
	assert.deepEqual( order( [ close ] ), [ 15 ] );
	assert.deepEqual( order( [] ), [] );
	assert.deepEqual( order( [ far, close ] ), [ 40, 15 ] );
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

test("crowd reuse advances the world clock and rebuilds on camera, region, publication or device changes", () => {
	let repeats = 0;
	const clocks = [], published = [], images = { upload: () => ({}), release() {} };
	const gpu = geometryFake( {
		prepareGpuBones: () => true,
		clockGpuBones: time => clocks.push( time ),
		repeatParticles: () => repeats++,
		publishActors: update => published.push( update )
	} );
	const world = createCharacters(), view = identity(), reflection = identity();
	const frame = ( time, mode, region = 257 ) =>
		world.prepare( gpu, images, region, view, false, time, true, true, false, reflection, mode );
	const first = frame( 1, "refresh" );
	assert.equal( frame( 2, "reuse" ), first );
	assert.deepEqual( clocks, [ 1, 2 ] );
	assert.equal( published.length, 1 );
	view[12] = 3;
	assert.notEqual( frame( 3, "reuse" ), first );
	reflection[13] = 4;
	frame( 4, "reuse" );
	frame( 5, "reuse", 258 );
	world.actors( [] );
	frame( 6, "reuse", 258 );
	world.invalidate();
	frame( 7, "reuse", 258 );
	frame( 8, undefined, 258 );
	frame( 9, "reuse", 258 );
	assert.equal( published.length, 8 );
	assert.deepEqual( clocks, [ 1, 2, 3, 4, 5, 6, 7, 8, 9 ] );
	const staged = frame( 10, "refresh" );
	world.actors( [] );
	assert.equal( frame( 11, "stage" ), staged );
	const updated = frame( 12, "reuse" );
	assert.notEqual( updated, staged );
	assert.equal( frame( 13, "reuse" ), updated );
	assert.equal( published.length, 10 );
	assert.equal( repeats, 3 );
	world.dispose( gpu, null );
});

test("a planned crowd uploads once and cannot survive newer actors, a camera cut or invalidation", () => {
	let uploads = 0, repeats = 0;
	const gpu = geometryFake( {
		prepareGpuBones: () => true,
		repeatParticles: () => repeats++,
		publishActors: () => uploads++
	} );
	const world = createCharacters(), view = identity(), images = { upload: () => ({}), release() {} };
	const frame = ( time, mode ) =>
		world.prepare( gpu, images, 257, view, false, time, true, true, false, undefined, mode );
	const first = frame( 1, "refresh" );
	world.actors( [] );
	assert.equal( frame( 2, "plan" ), first );
	assert.equal( uploads, 1 );
	const second = frame( 3, "reuse" );
	assert.notEqual( first, second );
	assert.equal( frame( 4, "reuse" ), second );
	assert.equal( uploads, 2 );
	assert.equal( frame( 5, "plan" ), second );
	world.actors( [] );
	const third = frame( 6, "reuse" );
	assert.notEqual( third, second );
	assert.equal( frame( 7, "plan" ), third );
	view[12] = 4;
	const fourth = frame( 8, "reuse" );
	assert.notEqual( fourth, third );
	assert.equal( frame( 9, "plan" ), fourth );
	world.invalidate();
	assert.notEqual( frame( 10, "reuse" ), fourth );
	assert.equal( uploads, 5 );
	assert.equal( repeats, 5 );
	world.dispose( gpu, null );
});

test("small camera turns keep the draws until an excluded body enters the real view", async () => {
	const { createCharacterCulling } = await import(
		sourceFileUrl( "src/engine/runtime/renderer/characters/character-culling.ts" ).href
	);
	const { prepareViewFrustum } = await import(
		sourceFileUrl( "src/engine/foundation/rendering/world-math.ts" ).href
	);
	const culling = createCharacterCulling( new Map( [ [ "mob", { radius: 1 } ] ] ), {}, {} );
	const actor = x => ({ gid: x, model: "mob", scale: 1, pose: { x, y: 0, z: 300, regionId: 257 } });
	const edge = actor( 310 ), outside = actor( 350 );
	const frame = { chains: new Map( [ [ 310, [ edge ] ], [ 350, [ outside ] ] ] ), origin: 257 };
	const view = identity();
	view[10] = 0;
	view[11] = 1;
	view[15] = 0;
	const planes = [ prepareViewFrustum( view ) ];
	culling.beginView( false );
	assert.equal( culling.chainInView( frame, edge, planes ), false );
	culling.beginView( true );
	assert.equal( culling.chainInView( frame, edge, planes ), true );
	assert.equal( culling.chainInView( frame, outside, planes ), false );
	const turn = view.slice();
	turn[8] = -0.02;
	assert.equal( culling.covered( view, turn ), true );
	turn[8] = -0.2;
	assert.equal( culling.covered( view, turn ), false );
	assert.equal( culling.covered( view, undefined ), false );
	culling.beginView( true );
	turn[3] = 1;
	assert.equal( culling.covered( view, turn ), false, "camera cut" );
});
