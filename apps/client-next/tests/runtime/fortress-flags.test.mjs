/*
===========================================================================

fortress-flags.test.mjs - the fortress crest banners and the crest they wear

The crest choice (foundation/gameplay/fortress-flags.ts), the manifest row
through the production catalog and presenter (runtime/characters/
fortress-flags.ts), and the renderer assembly whose crest part skins the
banner cloth. Resource readiness and the GPU are fixtures.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { geometryFake } from "../helpers/geometry-commands.mjs";
const {
	FORTRESS_FLAG_CLOTH,
	decodeFortressFlagPlacements,
	fortressFlagCrest,
	fortressFlagRefresh
} = await import( "../../src/engine/foundation/gameplay/fortress-flags.ts" );
const { createFortressFlagPresentation } = await import(
	"../../src/engine/runtime/characters/fortress-flags.ts"
);
const { createPresentationCatalog } = await import( "../../src/engine/runtime/characters/presentation-catalog.ts" );
const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );
const { previewYaw, radians } = await import( "../../src/engine/foundation/math/angles.ts" );

const PREFIX = 2;
const JANGAN = 1;
const BSR = "res/artifact/guild/flag/fortress_flag.bsr";
const GLB = "/assets/npc/artifact/guild/flag/fortress_flag.glb";
const MARKS = "https://agent.example/api";
// Region (x 168, y 96), the Jangan town gate.
const GATE_REGION = (96 << 8) | 168;

const guildFlag = {
	regionId: GATE_REGION,
	x: 800,
	y: 218,
	z: 1620,
	yaw: 0,
	type: 0,
	union: 0,
	fortress: "FORTRESS_JANGAN"
};
const unionFlag = { ...guildFlag, x: 1140, union: 1 };

/*
================
game

A gameplay state whose Jangan war row carries the holder's crests.
================
*/
/** @returns {any} */
function game( crests, extra = {} ) {
	return {
		pose: { regionId: GATE_REGION, x: 900, y: 218, z: 1600, angle: 0 },
		fortress: {
			worldId: 0,
			worlds: [],
			fortresses: [ { id: JANGAN, code: "FORTRESS_JANGAN" } ],
			wars: [ { id: JANGAN, name: "Jangan", flags: 0, ...(crests ? { crests } : {}) } ],
			registered: [],
			listId: 0
		},
		...extra
	};
}

const holder = { guildId: 5, guildCrest: 3, allianceId: 9, allianceCrest: 4 };

test("a guild banner wears the holder guild's crest, a union banner the union's after a refresh", () => {
	const listed = game( holder );
	assert.equal( fortressFlagCrest( guildFlag, listed, PREFIX, undefined ), "G2_5_3.crb" );
	assert.equal( fortressFlagCrest( unionFlag, listed, PREFIX, undefined ), "A2_9_4.crb" );
	// 4B9953: a union banner added under the current crests stays bare;
	// the guild banner is skinned at once.
	const addedWith = fortressFlagRefresh( unionFlag, listed );
	assert.equal( fortressFlagCrest( unionFlag, listed, PREFIX, addedWith ), undefined );
	assert.equal( fortressFlagCrest( guildFlag, listed, PREFIX, addedWith ), "G2_5_3.crb" );
	// A conquest replaces the war's crests: the next refresh skins it.
	const conquered = game( { ...holder, allianceCrest: 6 } );
	assert.equal( fortressFlagCrest( unionFlag, conquered, PREFIX, addedWith ), "A2_9_6.crb" );
});

test("a crest change re-skins the holder's banners", () => {
	const listed = game( holder );
	const changed = game( holder, {
		social: {
			crestUpdates: [ { name: "Holders", guildId: 5, crest: 8 }, {
				name: "Holders",
				allianceId: 9,
				allianceCrest: 7
			} ]
		}
	} );
	const addedWith = fortressFlagRefresh( unionFlag, listed );
	assert.equal( fortressFlagCrest( guildFlag, changed, PREFIX, addedWith ), "G2_5_8.crb" );
	assert.equal( fortressFlagCrest( unionFlag, changed, PREFIX, addedWith ), "A2_9_7.crb" );
});

test("no holder, a zero revision or a non-holder type shows the banner's own cloth", () => {
	assert.equal( fortressFlagCrest( guildFlag, game( undefined ), PREFIX, undefined ), undefined );
	assert.equal( fortressFlagCrest( guildFlag, null, PREFIX, undefined ), undefined );
	const cleared = game( { guildId: 5, guildCrest: 0, allianceId: 0, allianceCrest: 0 } );
	assert.equal( fortressFlagCrest( guildFlag, cleared, PREFIX, undefined ), undefined );
	assert.equal( fortressFlagCrest( unionFlag, cleared, PREFIX, undefined ), undefined );
	// Type 1 is an event-zone object (key kind 1), never a crest holder.
	assert.equal( fortressFlagCrest( { ...guildFlag, type: 1 }, game( holder ), PREFIX, undefined ), undefined );
	// Another fortress's banner reads its own war row.
	assert.equal(
		fortressFlagCrest( { ...guildFlag, fortress: "FORTRESS_HOTAN" }, game( holder ), PREFIX, undefined ),
		undefined
	);
});

test("placements reject malformed rows", () => {
	assert.deepEqual( decodeFortressFlagPlacements( [ guildFlag ] ), [ guildFlag ] );
	assert.throws( () => decodeFortressFlagPlacements( [ { ...guildFlag, regionId: 0x8001 } ] ) );
	assert.throws( () => decodeFortressFlagPlacements( [ { ...guildFlag, fortress: "" } ] ) );
	assert.throws( () => decodeFortressFlagPlacements( [ { ...guildFlag, x: "800" } ] ) );
	assert.throws( () => decodeFortressFlagPlacements( {} ) );
});

/*
================
presenter

The production catalog admits a fortress-flag manifest row; the presenter
publishes its banners against fixture resources and renderer.
================
*/
function presenter() {
	const published = createPresentationCatalog( {
		resources: {
			accepted() {},
			rejected( _path, error ) {
				throw error;
			}
		},
		sounds: { catalog() {} },
		referenceAppearances: { setReferences() {} }
	} );
	published.admit( {
		path: "/assets/npc/manifest.json",
		buffer: new TextEncoder().encode( JSON.stringify( {
			models: {
				[BSR]: {
					codename: BSR,
					kind: "fortress-flag",
					bsr: BSR,
					requiredBy: [],
					placements: [ guildFlag, unionFlag ]
				}
			},
			resources: { [BSR]: { glb: GLB, clips: [] } }
		} ) ).buffer
	} );
	const assemblies = [], cold = new Set();
	let gid = -1;
	const flags = createFortressFlagPresentation( () => gid-- );
	const step = ( gameplay, clocks ) => {
		const next = new Map();
		flags.present( { gameplay, next, clocks }, {
			flags: [ ...published.fortressFlags.values() ],
			crests: { marksBase: MARKS, prefix: PREFIX },
			resources: { ready: path => !cold.has( path ), plan: paths => paths.every( path => !cold.has( path ) ) },
			renderer: { setCharacterAssembly: ( ...args ) => assemblies.push( args ) }
		} );
		return [ ...next.values() ];
	};
	return { step, assemblies, cold, flags };
}

test("the manifest's banners stand at their rows and wear the crest once it is resident", () => {
	const p = presenter(), crest = `${MARKS}/marks/G2_5_3.crb`;
	p.cold.add( crest );
	let actors = p.step( game( holder ) );
	assert.equal( actors.length, 2 );
	assert.deepEqual( actors[0]?.pose, { regionId: GATE_REGION, x: 800, y: 218, z: 1620, yaw: previewYaw( 0 ) } );
	// The crest is not resident yet: both banners draw their own cloth.
	assert.deepEqual( p.assemblies.map( a => a[2] ), [ [], [] ] );
	p.cold.clear();
	p.assemblies.length = 0;
	actors = p.step( game( holder ) );
	assert.equal( actors[0]?.model, `fortress-flag:${GLB}:${crest}` );
	assert.deepEqual( p.assemblies[0], [ actors[0]?.model, GLB, [ {
		model: crest,
		parts: [],
		covers: [],
		skins: [ FORTRESS_FLAG_CLOTH ]
	} ] ] );
	// The union banner came in with the list already current: bare (4B9953).
	assert.equal( actors[1]?.model, `fortress-flag:${GLB}` );
	// A conquest refreshes every banner; the union one takes its crest.
	actors = p.step( game( { ...holder, allianceCrest: 6 } ) );
	assert.equal( actors[1]?.model, `fortress-flag:${GLB}:${MARKS}/marks/A2_9_6.crb` );
});

/*
================
TestStandingBannerRepublishedWithItsClock

#4751: a banner whose model holds is the same frozen actor every frame,
its clock in the frame's table, so the renderer copies only its clocks.
Built afresh, every banner was copied in full every frame. The crest
arriving changes the model, and with it the actor.
================
*/
test("a standing banner is published again with its clock until its crest arrives", () => {
	const p = presenter(), crest = `${MARKS}/marks/G2_5_3.crb`;
	p.cold.add( crest );
	const first = new Map(), second = new Map();
	const before = p.step( game( holder ), first ), again = p.step( game( holder ), second );
	assert.equal( again[0], before[0] );
	assert.ok( Object.isFrozen( again[0] ) );
	assert.ok( first.has( before[0] ) && second.has( again[0] ) );
	p.cold.clear();
	const dressed = p.step( game( holder ), new Map() );
	assert.notEqual( dressed[0], before[0] );
	assert.equal( dressed[0]?.model, `fortress-flag:${GLB}:${crest}` );
});

test("banners leave with the player's region and come back with the current refresh", () => {
	const p = presenter();
	assert.equal( p.step( game( holder ) ).length, 2 );
	const away = game( holder );
	assert.deepEqual( p.step( { ...away, pose: { ...away.pose, regionId: GATE_REGION + 5 } } ), [] );
	assert.deepEqual( p.step( null ), [] );
	const back = p.step( game( holder ) );
	assert.equal( back.length, 2 );
	assert.equal( back[1]?.model, `fortress-flag:${GLB}` );
});

test("the renderer draws the skinned cloth with the crest image and the rest with their own", () => {
	const root = { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] };
	const identity = () => Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
	const primitive = ( name, image ) => /** @type {any} */ ({
		name,
		node: 0,
		joints: [ 0 ],
		inverseBind: identity(),
		image,
		geometry: {
			positions: Float32Array.of( 0, 0, 0, 1, 0, 0, 0, 1, 0 ),
			indices: Uint32Array.of( 0, 1, 2 ),
			transform: identity(),
			material: { color: [ 1, 1, 1, 1 ] }
		}
	});
	const image = id => ({ id, width: 16, height: 16, close() {} });
	const owner = createCharacters(), banner = [ image( "cloth" ), image( "pole" ) ], crest = image( "crest" );
	owner.model( "flag", {
		nodes: [ root ],
		images: banner.map( ( { width, height } ) => ({ width, height }) ),
		clips: [],
		primitives: [ primitive( FORTRESS_FLAG_CLOTH, 0 ), primitive( "fortress_flagbong", 1 ) ]
	}, banner );
	owner.model( "crest", { nodes: [], primitives: [], clips: [], images: [ { width: 16, height: 16 } ] }, [ crest ] );
	owner.assembly( "skinned", "flag", [ { model: "crest", parts: [], covers: [], skins: [ FORTRESS_FLAG_CLOTH ] } ] );
	const gpu = geometryFake( {
		upload( _data, texture ) {
			return { texture };
		},
		release() {}
	} );
	const imageOwner = { upload: value => value, release() {} };
	owner.actors( [ {
		gid: 1,
		model: "skinned",
		pose: { regionId: 257, x: 0, y: 0, z: 0, yaw: radians( 0 ) },
		scale: 1,
		clip: "",
		time: 0,
		loop: true
	} ] );
	const draws = /** @type {any[]} */ (owner.prepare( gpu, imageOwner, 257, undefined, false, 0 ));
	assert.deepEqual( draws.map( d => d.texture.id ).sort(), [ "crest", "pole" ] );
	owner.dispose( gpu, imageOwner );
});

test("a crest file loads through the character lane as a one-image model", async () => {
	const { createCharacterResources } = await import(
		"../../src/engine/runtime/characters/resources/resources.ts"
	);
	const crest = `${MARKS}/marks/G2_5_3.crb`, image = { width: 16, height: 16, close() {} };
	const requests = [], admitted = [], results = new Map();
	const assets = {
		available: () => 4,
		request( url, limit, decode ) {
			requests.push( { url, limit, decode } );
			results.set( requests.length, { kind: "image", id: requests.length, image } );
			return requests.length;
		},
		take( id ) {
			const result = results.get( id );
			results.delete( id );
			return result;
		},
		cancel() {}
	};
	const resources = createCharacterResources(
		/** @type {any} */ (assets),
		/** @type {any} */ ({
			setCharacterModel: ( ...args ) => admitted.push( args ),
			setCharacterAnimation() {},
			retainCharacterModels() {}
		}),
		"http://fixture.invalid"
	);
	resources.begin( 0 );
	assert.equal( resources.ready( crest ), false );
	assert.deepEqual( requests, [ { url: crest, limit: 256, decode: "crest" } ] );
	resources.poll();
	assert.equal( admitted[0]?.[0], crest );
	assert.deepEqual( admitted[0]?.[1].images, [ { width: 16, height: 16 } ] );
	assert.deepEqual( admitted[0]?.[2], [ image ] );
	assert.equal( resources.ready( crest ), true );
});
