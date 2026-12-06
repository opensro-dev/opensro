/*
===========================================================================

sound-presentation.test.mjs - tests for the client modules it imports

Loads the TypeScript sources directly through the shared native loader
(tests/helpers/native-source-loader.mjs), so the tests exercise the same
modules the client ships, not a per-test bundle.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
import { readPublishedAssetJsonSync } from "../../../../scripts/lib/publishedAsset.mjs";
async function load( file ) {
	return import( sourceFileUrl( "src/engine/" + file + ".ts" ).href );
}
const { decodeSoundTerrain, sampleFootstepSurface, sampleSoundTerrain } = await load(
	"foundation/audio/terrain-sounds"
);
const { createCharacterSounds } = await load( "runtime/characters/sounds/sounds" );
test("retail pickup cue selects ITEM once for any picker, without positional attenuation", () => {
	const heard = [], sounds = createCharacterSounds( e => heard.push( e ) );
	const catalog = readPublishedAssetJsonSync( "/assets/audio/effectsound.json" );
	const manifest = readPublishedAssetJsonSync( "/assets/anim/manifest.json" );
	sounds.catalog( catalog.rules );
	const pick = manifest.models.CHAR_CH_MAN_ADVENTURER.pick;
	sounds.advance(
		1,
		"pick",
		10,
		0,
		false,
		pick,
		10,
		() => ({
			profile: "PCM_ADVENTURER",
			position: [ 9000, 100, 8000 ],
			surface: undefined,
			context: { player: true, skill: "FIRE", critical: true }
		}),
		"pose"
	);
	sounds.advance(
		1,
		"pick",
		10,
		.2,
		false,
		pick,
		10.2,
		() => ({
			profile: "PCM_ADVENTURER",
			position: [ 9000, 100, 8000 ],
			surface: undefined,
			context: { player: false }
		}),
		"pose"
	);
	assert.equal( heard.length, 1 );
	assert.match( heard[0].path, /\/itpickup\.wav$/ );
	assert.equal( heard[0].spatial, false );
	assert.equal( heard[0].gain, 1 );
});
test("Manyang authored attack cues select only their physical attack rows", () => {
	const heard = [],
		sounds = createCharacterSounds( e => heard.push( e ) ),
		catalog = readPublishedAssetJsonSync( "/assets/audio/effectsound.json" );
	sounds.catalog( catalog.rules );
	for ( const [n, expected] of [ [ 1, "battswordhit2n.wav" ], [ 2, "bataxehit2n.wav" ] ] ) {
		const skill = "MSKILL_CH_MANGNYANG_ATTACK0" + n;
		assert.equal(
			sounds.emit(
				"hit" + n,
				"MOB_MANGNYANG",
				[ "SND_CRIDMG", "SND_DMG" ],
				{ player: false, skill, critical: true },
				[ 0, 0, 0 ],
				0
			),
			true
		);
		assert.ok( heard.at( -1 ).path.endsWith( "/" + expected ) );
	}
	const count = heard.length;
	assert.equal(
		sounds.emit( "missing", "MOB_MANGNYANG", [ "SND_DMG" ], { player: false, skill: "UNRELATED_FIRE_SKILL" }, [
			0,
			0,
			0
		], 0 ),
		false
	);
	assert.equal( heard.length, count );
});
const { createAudio } = await load( "runtime/audio/audio" );
const { createPresentationRandom } = await load( "runtime/random/random" );

test("buff retirement uses the published positional cue without a variant RNG draw", async t => {
	const paths = [], panners = [], started = [], gains = [];
	const node = () => ({ connect() {}, disconnect() {} });
	class Context {
		state = "running";
		destination = {};
		listener = { positionX: {}, positionY: {}, positionZ: {} };
		resume() {
			return Promise.resolve();
		}
		close() {
			return Promise.resolve();
		}
		decodeAudioData() {
			return Promise.resolve( { length: 100, numberOfChannels: 1 } );
		}
		createBufferSource() {
			return {
				...node(),
				start() {
					started.push( this );
				},
				stop() {
					this.onended?.();
				}
			};
		}
		createGain() {
			const n = { ...node(), gain: {} };
			gains.push( n );
			return n;
		}
		createPanner() {
			const n = { ...node(), positionX: {}, positionY: {}, positionZ: {} };
			panners.push( n );
			return n;
		}
	}
	const old = globalThis.AudioContext;
	globalThis.AudioContext = Context;
	t.after( () => {
		if ( old ) globalThis.AudioContext = old;
		else delete globalThis.AudioContext;
	} );
	const audio = createAudio(
		{
			available: () => 4,
			request: path => {
				paths.push( path );
				return paths.length;
			},
			take: () => ({ kind: "bytes", buffer: new ArrayBuffer( 1 ) }),
			cancel() {}
		},
		"http://fixture.invalid",
		{
			range() {
				throw Error( "Literal buff sound must not consume RNG" );
			}
		}
	);
	audio.unlock();
	audio.buffEnded( 0, [ 100, 20, 200 ] );
	audio.step( 0, [ 100, 20, 200 ] );
	audio.step( .01, [ 100, 20, 200 ] );
	await new Promise( setImmediate );
	audio.step( .02, [ 100, 20, 200 ] );
	assert.equal( started.length, 1 );
	assert.ok( paths[0].endsWith( "/sfx/prim/snd/ui/buf_disappear.wav" ) );
	// Web Audio is right-handed: the left-handed world reaches it with Z mirrored (space.ts).
	assert.deepEqual( [ panners[0].positionX.value, panners[0].positionY.value, panners[0].positionZ.value ], [
		100,
		20,
		-200
	] );
	assert.equal(
		gains[0].gain.value,
		Math.pow( 10, -.5 ),
		"unit cue gain still obeys the native default effects slider"
	);
	audio.dispose();
});
test("published Jangan surface and player animation select authored movement sounds", () => {
	const bundle = readPublishedAssetJsonSync( "/assets/world/outdoor/regions/region-61a8.json" ),
		terrain = decodeSoundTerrain( bundle );
	assert.ok( terrain.length > 0 );
	const row = terrain.find( row => row.regionId === 0x61a8 ), index = row.types.indexOf( 3 );
	assert.ok( index >= 0, "Jangan contains stone ground" );
	const surface = sampleSoundTerrain( terrain, {
		regionId: row.regionId,
		x: (index % 96) * 20 + 1,
		z: Math.floor( index / 96 ) * 20 + 1
	} );
	assert.equal( surface, "STONE" );
	assert.equal( sampleSoundTerrain( [], {} ), "DIRT" );
	// #5538: ground the loaded bundle does not classify (a dungeon floor
	// carries no terrain tile grid) is unclassified ground, not silence.
	assert.equal( sampleSoundTerrain( [], { regionId: 0x8005, x: 4072, z: 9925 } ), "DIRT" );
	assert.equal( sampleSoundTerrain( terrain, { regionId: row.regionId, x: 96 * 20, z: 0 } ), "DIRT" );
	const heard = [], sounds = createCharacterSounds( e => heard.push( e ), () => 0 );
	sounds.catalog(
		readPublishedAssetJsonSync( "/assets/audio/effectsound.json" ).rules
	);
	const run = readPublishedAssetJsonSync( "/assets/anim/manifest.json" ).models
		.CHAR_CH_MAN_ADVENTURER.run;
	sounds.advance(
		1,
		"run",
		0,
		0,
		true,
		run,
		0,
		() => ({ profile: "CH_MAN", position: [ 0, 0, 0 ], surface: surface, context: { player: true } }),
		"pose"
	);
	sounds.advance(
		1,
		"run",
		0,
		.31,
		true,
		run,
		.31,
		() => ({ profile: "CH_MAN", position: [ 0, 0, 0 ], surface: surface, context: { player: true } }),
		"pose"
	);
	assert.equal( heard.length, 1 );
	assert.match( heard[0].path, /mvwalkhground/i );
});
test("a dungeon bundle's region-frame tile grid answers its floors' surfaces (#5802)", () => {
	// A synthetic dungeon bundle: region 0x8005, a 4x3 tile frame whose
	// origin sits off the sector grid (negative X), one stone tile, one
	// water tile, one tile whose texture carries no classification.
	const tiles = new Uint16Array( 4 * 3 );
	tiles[1] = 1;
	tiles[1 * 4 + 2] = 3;
	tiles[2 * 4 + 0] = 2;
	const bundle = {
		source: { sectorX: 5, sectorY: 128 },
		navmesh: {
			regions: [ {
				dx: 0,
				dz: 0,
				tileOriginX: -40,
				tileOriginZ: 100,
				tilesX: 4,
				tilesZ: 3,
				tileTextureIds: Buffer.from( tiles.buffer ).toString( "base64" )
			} ]
		},
		terrainTextures: {
			tileCatalog: {
				referencedTiles: [
					{ textureId: 1, flags: 3 },
					{ textureId: 2 },
					{ textureId: 3, flags: 7 }
				]
			}
		}
	};
	const terrain = decodeSoundTerrain( bundle );
	assert.equal( terrain.length, 1 );
	assert.equal( terrain[0].regionId, 0x8005 );
	// Tile (1, 0) centre: the stone tomb floor.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -15, z: 105 } ), "STONE" );
	// Tile (2, 1): the water-covered floor.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: 5, z: 125 } ), "WATER" );
	// Tile (0, 2): a texture with no classification stays unclassified.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -35, z: 145 } ), "DIRT" );
	// Off the region frame, on either side: unclassified, not silence.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: 100, z: 105 } ), "DIRT" );
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -100, z: 105 } ), "DIRT" );
	// A framed row whose grid lies about its size is refused.
	const lying = structuredClone( bundle );
	lying.navmesh.regions[0].tilesX = 0;
	assert.throws( () => decodeSoundTerrain( lying ), /Invalid sound terrain frame/ );
	const short = structuredClone( bundle );
	short.navmesh.regions[0].tileTextureIds = Buffer.from( new Uint16Array( 3 ).buffer ).toString( "base64" );
	assert.throws( () => decodeSoundTerrain( short ), /Invalid terrain sound tiles/ );
});
test("stacked dungeon floors answer the layer nearest the pose's height (#5822)", () => {
	// The #5802 bundle's frame, with stacked layers: the stone tomb
	// floor tile stands at height 2 with a wooden deck at height 10
	// over it; the water tile holds a single layer at height 2; every
	// other tile holds none.
	const tiles = new Uint16Array( 4 * 3 );
	tiles[1] = 1;
	tiles[1 * 4 + 2] = 3;
	tiles[2 * 4 + 0] = 2;
	const offsets = new Uint32Array( [ 0, 0, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3 ] );
	const bundle = {
		source: { sectorX: 5, sectorY: 128 },
		navmesh: {
			regions: [ {
				dx: 0,
				dz: 0,
				tileOriginX: -40,
				tileOriginZ: 100,
				tilesX: 4,
				tilesZ: 3,
				tileTextureIds: Buffer.from( tiles.buffer ).toString( "base64" ),
				tileLayerOffsets: Buffer.from( offsets.buffer ).toString( "base64" ),
				tileLayerHeights: Buffer.from( new Float32Array( [ 2, 10, 2 ] ).buffer ).toString( "base64" ),
				tileLayerTextureIds: Buffer.from( new Uint16Array( [ 1, 4, 3 ] ).buffer ).toString( "base64" )
			} ]
		},
		terrainTextures: {
			tileCatalog: {
				referencedTiles: [
					{ textureId: 1, flags: 3 },
					{ textureId: 2 },
					{ textureId: 3, flags: 7 },
					{ textureId: 4, flags: 5 }
				]
			}
		}
	};
	const terrain = decodeSoundTerrain( bundle );
	// On the stone floor under the deck, and on the deck itself.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -15, z: 105, y: 3 } ), "STONE" );
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -15, z: 105, y: 9 } ), "WOOD" );
	// Halfway between the layers the lower one answers; a pose
	// carrying no height reads the lowest layer, as before layers.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -15, z: 105, y: 6 } ), "STONE" );
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -15, z: 105 } ), "STONE" );
	// The single-layer water tile answers water at any height.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: 5, z: 125, y: 40 } ), "WATER" );
	// A tile with no layers stays unclassified.
	assert.equal( sampleSoundTerrain( terrain, { regionId: 0x8005, x: -35, z: 105, y: 2 } ), "DIRT" );
	// A row whose layers lie is refused: one array without its kin,
	// or a layer count the heights do not carry.
	const partial = structuredClone( bundle );
	delete partial.navmesh.regions[0].tileLayerHeights;
	assert.throws( () => decodeSoundTerrain( partial ), /Invalid terrain sound layers/ );
	const lying = structuredClone( bundle );
	lying.navmesh.regions[0].tileLayerHeights = Buffer.from( new Float32Array( [ 2 ] ).buffer ).toString( "base64" );
	assert.throws( () => decodeSoundTerrain( lying ), /Invalid terrain sound layers/ );
});
test("dungeon floor footsteps sound the grid only while the Experimental row is on (#5802)", () => {
	// One dungeon row (0x8005, a single stone tile at the origin) and one
	// outdoor row (region 0x0102, a single stone tile at the sector origin).
	const stone = Buffer.from( new Uint16Array( [ 1 ] ).buffer ).toString( "base64" );
	const outdoorTiles = new Uint16Array( 96 * 96 );
	outdoorTiles[0] = 1;
	const catalog = { tileCatalog: { referencedTiles: [ { textureId: 1, flags: 3 } ] } };
	const rows = [
		...decodeSoundTerrain( {
			source: { sectorX: 5, sectorY: 128 },
			navmesh: {
				regions: [ {
					dx: 0,
					dz: 0,
					tileOriginX: 0,
					tileOriginZ: 0,
					tilesX: 1,
					tilesZ: 1,
					tileTextureIds: stone
				} ]
			},
			terrainTextures: catalog
		} ),
		...decodeSoundTerrain( {
			source: { sectorX: 2, sectorY: 1 },
			navmesh: {
				regions: [ { dx: 0, dz: 0, tileTextureIds: Buffer.from( outdoorTiles.buffer ).toString( "base64" ) } ]
			},
			terrainTextures: catalog
		} )
	];
	const cave = { regionId: 0x8005, x: 5, z: 5 }, field = { regionId: 0x0102, x: 5, z: 5 };
	// Off (the default): every dungeon floor is unclassified, as #5538 left it.
	assert.equal( sampleFootstepSurface( rows, cave, false ), "DIRT" );
	// On: the dungeon grid answers.
	assert.equal( sampleFootstepSurface( rows, cave, true ), "STONE" );
	// Outdoors the row decides either way.
	assert.equal( sampleFootstepSurface( rows, field, false ), "STONE" );
	assert.equal( sampleFootstepSurface( rows, field, true ), "STONE" );
});
test("footstep variants match the complete surface selector instead of being dropped or mixed", () => {
	const heard = [], sounds = createCharacterSounds( e => heard.push( e ), ( min, max ) => max - 1 );
	const rule = ( event2, file ) => ({
		object: "PLAYER",
		handle: "SND_WALK1",
		skillId: "-",
		event1: "FIELD",
		event2,
		event3: "-",
		publicPath: "/assets/audio/" + file
	});
	sounds.catalog( [ rule( "WOOD", "a.wav" ), rule( "WOOD", "b.wav" ), rule( "STONE", "stone.wav" ), {
		...rule( "WOOD", "skill.wav" ),
		skillId: "123"
	} ] );
	sounds.advance(
		1,
		"walk",
		0,
		.1,
		true,
		{ durationMs: 1000, soundEvents: [ { cursorMs: 50, cue: "snd_walk1" } ] },
		.1,
		() => ({ profile: "CHAR", position: [ 0, 0, 0 ], surface: "WOOD", context: { player: true } }),
		"pose"
	);
	assert.equal( heard.length, 1 );
	assert.ok( heard[0].path.endsWith( "/b.wav" ) );
});
test("distant cues allocate nothing; cold expired cues warm the cache without late playback", async t => {
	let requested = 0, cancelled = 0, started = 0, finish;
	const panners = [];
	const node = () => ({ connect() {}, disconnect() {} });
	class Context {
		state = "running";
		destination = {};
		listener = { positionX: {}, positionY: {}, positionZ: {} };
		resume() {
			return Promise.resolve();
		}
		close() {
			return Promise.resolve();
		}
		decodeAudioData() {
			return new Promise( resolve => finish = resolve );
		}
		createBufferSource() {
			return {
				...node(),
				start() {
					started++;
				},
				stop() {
					this.onended?.();
				}
			};
		}
		createGain() {
			return { ...node(), gain: {} };
		}
		createPanner() {
			const p = { ...node(), positionX: {}, positionY: {}, positionZ: {} };
			panners.push( p );
			return p;
		}
	}
	const old = globalThis.AudioContext;
	globalThis.AudioContext = Context;
	t.after( () => {
		if ( old ) globalThis.AudioContext = old;
		else delete globalThis.AudioContext;
	} );
	const audio = createAudio(
		{
			available: () => 4,
			request: () => ++requested,
			take: () => ({ kind: "bytes", buffer: new ArrayBuffer( 1 ) }),
			cancel() {
				cancelled++;
			}
		},
		"http://fixture.invalid",
		createPresentationRandom( 1 )
	);
	audio.unlock();
	const cue = ( id, x, expires ) => ({ id, path: "/assets/audio/step.wav", gain: 1, x, y: 0, z: 0, expires });
	audio.enqueue( cue( "far", 300, 10 ) );
	audio.step( 0, [ 0, 0, 0 ] );
	assert.equal( requested, 0 );
	audio.enqueue( cue( "cold", 0, .25 ) );
	audio.step( 0, [ 0, 0, 0 ] );
	audio.step( 1, [ 0, 0, 0 ] );
	defined( finish )( { length: 100, numberOfChannels: 1 } );
	await new Promise( setImmediate );
	audio.step( 1, [ 0, 0, 0 ] );
	assert.equal( started, 0 );
	assert.equal( cancelled, 0 );
	audio.enqueue( cue( "next", 0, 2 ) );
	audio.step( 1, [ 0, 0, 0 ] );
	assert.equal( requested, 1 );
	assert.equal( started, 1 );
	assert.equal( panners[0].distanceModel, "linear" );
	assert.equal( panners[0].maxDistance, 300 );
	assert.equal( panners[0].refDistance, 100 );
	assert.equal( panners[0].panningModel, "equalpower" );
	audio.dispose();
});
test("a listener without position parameters (Firefox) is placed through setPosition", t => {
	const placed = [], turned = [];
	const node = () => ({ connect() {}, disconnect() {} });
	class Context {
		state = "running";
		destination = {};
		listener = {
			setPosition( ...xyz ) {
				placed.push( xyz );
			},
			setOrientation( ...v ) {
				turned.push( v );
			}
		};
		resume() {
			return Promise.resolve();
		}
		close() {
			return Promise.resolve();
		}
		createGain() {
			return { ...node(), gain: {} };
		}
	}
	const old = globalThis.AudioContext;
	globalThis.AudioContext = Context;
	t.after( () => {
		if ( old ) globalThis.AudioContext = old;
		else delete globalThis.AudioContext;
	} );
	const audio = createAudio(
		{ available: () => 4, request: () => 1, take: () => undefined, cancel() {} },
		"http://fixture.invalid",
		{ range: () => 0 }
	);
	audio.unlock();
	audio.step( 0, [ 1, 2, 3 ], { forward: [ 0, 0, -1 ], up: [ 0, 1, 0 ] } );
	// World space reaches Web Audio with Z mirrored (space.ts).
	assert.deepEqual( placed.at( -1 ), [ 1, 2, -3 ] );
	assert.deepEqual( turned.at( -1 ), [ 0, 0, 1, 0, 1, 0 ] );
	audio.dispose();
});
