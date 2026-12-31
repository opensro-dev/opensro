/*
===========================================================================

effect-budget.test.mjs - a crowd's skill effects all draw

The original keeps each character's decorations in an unbounded list
(CICharactor_AppendOwnedDecoration 85C020). The port's effect budget is
sized above a crowd's load: a crowd of casts all draws, and past the
budget the farthest attached effects give way instead of the frame
drawing nothing.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );
const { createCharacterEffects } = await import( "../../src/engine/runtime/characters/effects/effects.ts" );
const { trimToEffectBudget, sharedCharacterRoom } = await import(
	"../../src/engine/foundation/animation/effect-room.ts"
);
const { createCharacterSelection } = await import( "../../src/engine/foundation/animation/character-selection.ts" );

/*
================
effectOwner

An effect owner whose one skill (1) is a single AT_TARGET stage.
================
*/
function effectOwner() {
	let requestId = 0;
	const jobs = new Map();
	return createCharacterEffects(
		{
			available: () => 4,
			progress: () => null,
			health: () => ({ phase: "running" }),
			install() {},
			textureFeatures() {},
			hdTextures() {},
			wholeGameInstall() {},
			dispose() {
				jobs.clear();
			},
			request( url, limit, decode ) {
				const result = decode === "effects" ?
					{
						kind: "effects",
						catalog: {
							"1": {
								clips: [ "attack1" ],
								stages: [ {
									resource: "hit.efp",
									damageEvent: false,
									startEvent: 1,
									action: "AT_TARGET",
									move: "MOV_NONE",
									bone: null,
									offset: [ 0, 0, 0 ],
									targetBone: null,
									targetOffset: [ 0, 0, 0 ],
									life: 0,
									sound: null,
									count: 1,
									scripts: []
								} ]
							},
							// Port-only (#3921): skill 2 is one caster-side
							// stage, the particle the simplified step drops.
							"2": {
								clips: [ "attack1" ],
								stages: [ {
									resource: "hit.efp",
									damageEvent: false,
									startEvent: 1,
									action: "AT_SOURCE",
									move: "MOV_NONE",
									bone: null,
									offset: [ 0, 0, 0 ],
									targetBone: null,
									targetOffset: [ 0, 0, 0 ],
									life: 0,
									sound: null,
									count: 1,
									scripts: []
								} ]
							}
						}
					} :
					{
						kind: "bytes",
						buffer: new TextEncoder().encode( JSON.stringify( {
							format: "sro-skill-stage-models",
							models: {}
						} ) ).buffer
					};
				jobs.set( ++requestId, result );
				return requestId;
			},
			take( id ) {
				const result = jobs.get( id );
				jobs.delete( id );
				return result;
			},
			cancel( id ) {
				jobs.delete( id );
			}
		},
		"http://localhost",
		() => {},
		createPresentationRandom( 1 )
	);
}

/*
================
character
================
*/
function character( gid, kind, x ) {
	return { gid, refObjId: 1, kind, name: `c${gid}`, regionId: 257, x, y: 0, z: 0, heading: 0 };
}

test("a crowd of 200 casts all draw, past the old 128 cast cap", () => {
	const effect = effectOwner();
	const crowd = 200;
	const entities = [], casts = [];
	for ( let i = 0; i < crowd; i++ ) {
		entities.push( character( 1000 + i, "player", i ), character( 5000 + i, "monster", i + 0.5 ) );
		casts.push( { token: i + 1, caster: 1000 + i, target: 5000 + i, skill: 1, damage: 0, fatal: false } );
	}
	const gameplay = {
		casts,
		localGid: 1000,
		revision: 0,
		pose: null,
		authoritativePose: null,
		pendingMoves: 0,
		acknowledgedMove: 0,
		target: 0,
		targetPending: 0,
		inventory: [],
		inventoryPending: false,
		vitals: [],
		error: null
	};
	let drawn = [];
	for ( const time of [ 0, 0.1, 0.2, 0.3 ] ) {
		drawn = effect.step(
			entities,
			gameplay,
			time,
			() => true,
			() => 0.5,
			casts.map( cast => ({ cast, phase: "SHOT", event: 1, at: time }) )
		);
		if ( drawn.length ) break;
	}
	assert.equal( effect.error(), null );
	assert.equal( drawn.length, crowd, "every cast draws its effect" );
	assert.deepEqual(
		effect.takeBudget(),
		{ actors: crowd, gaveWay: 0 },
		"the probe sees the crowd, nothing gave way"
	);
	effect.dispose();
});

test("other players' effects follow the crowd step; own and monster casts never cut", () => {
	// Port-only, not native (#3921): the local player (1000), a party
	// member (1001, on the roster), a stranger (1002) and a monster
	// (5003) each cast the hit-mark skill (1); the party member and the
	// stranger also cast the particle skill (2).
	const entities = [
		character( 1000, "player", 0 ),
		character( 1001, "player", 1 ),
		character( 1002, "player", 2 ),
		character( 5000, "monster", 0.5 ),
		character( 5001, "monster", 1.5 ),
		character( 5002, "monster", 2.5 ),
		character( 5003, "monster", 3 )
	];
	const casts = [
		{ token: 1, caster: 1000, target: 5000, skill: 1, damage: 0, fatal: false },
		{ token: 2, caster: 1001, target: 5001, skill: 1, damage: 0, fatal: false },
		{ token: 3, caster: 1001, target: 5001, skill: 2, damage: 0, fatal: false },
		{ token: 4, caster: 1002, target: 5002, skill: 1, damage: 0, fatal: false },
		{ token: 5, caster: 1002, target: 5002, skill: 2, damage: 0, fatal: false },
		{ token: 6, caster: 5003, target: 1000, skill: 1, damage: 0, fatal: false }
	];
	const gameplay = {
		casts,
		localGid: 1000,
		revision: 0,
		pose: null,
		authoritativePose: null,
		pendingMoves: 0,
		acknowledgedMove: 0,
		target: 0,
		targetPending: 0,
		inventory: [],
		inventoryPending: false,
		vitals: [],
		social: {
			localName: "c1000",
			self: 0,
			leader: 0,
			options: 0,
			members: [ { id: 1, name: "c1001", model: 0, level: 0, status: 0, region: 0, x: 0, y: 0, z: 0, war: 0 } ],
			guild: null,
			invitation: null,
			error: null
		},
		error: null
	};
	// all: every cast draws. simplified: the two particles give way,
	// the hit marks stay. none: only the local player's and the
	// monster's casts draw.
	const expected = { all: 6, simplified: 4, none: 2 };
	// The crowd steps under test (OtherPlayerEffects in effect-owner.ts).
	const tiers = /** @type {import("../../src/engine/foundation/animation/effect-owner.ts").OtherPlayerEffects[]} */ (
		[ "all", "simplified", "none" ]
	);
	for ( const tier of tiers ) {
		const count = expected[tier];
		const effect = effectOwner();
		let drawn = [];
		for ( const time of [ 0, 0.1, 0.2, 0.3 ] ) {
			drawn = effect.step(
				entities,
				gameplay,
				time,
				() => true,
				() => 0.5,
				casts.map( cast => ({ cast, phase: "SHOT", event: 1, at: time }) ),
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				undefined,
				tier
			);
			if ( drawn.length ) break;
		}
		assert.equal( effect.error(), null );
		assert.equal( drawn.length, count, `${tier}: the crowd step admits ${count}` );
		assert.equal( effect.takeBudget().actors, count, `${tier}: the probe counts what drew` );
		effect.dispose();
	}
});

test("past the budget the farthest attached effects give way, nearest and order kept", () => {
	const at = ( x, regionId = 257 ) => ({ pose: { regionId, x, z: 0 }, x });
	const actors = [ at( 5 ), at( 900 ), at( 1 ), at( 0, 258 ), at( 2 ) ];
	assert.equal( trimToEffectBudget( actors, 3, { regionId: 257, x: 0, z: 0 } ), 2, "two gave way" );
	// Region 258 lies 1920 east: it and x 900 are the two farthest.
	assert.deepEqual( actors.map( a => a.x ), [ 5, 1, 2 ] );
	const unplaced = [ at( 1 ), at( 2 ), at( 3 ) ];
	trimToEffectBudget( unplaced, 2, undefined );
	assert.deepEqual( unplaced.map( a => a.x ), [ 1, 2 ], "without a player pose the newest give way" );
	const within = [ at( 1 ) ];
	assert.equal( trimToEffectBudget( within, 4, { regionId: 257, x: 0, z: 0 } ), 0 );
	assert.equal( within.length, 1 );
});

test("a full item-effect queue skips the newest and counts it for the probe", () => {
	const effect = effectOwner();
	const source = character( 1, "player", 0 );
	for ( let i = 0; i < 2049; i++ ) effect.item( { kind: "item-effect", source, item: 1, typeFlags: 0 } );
	assert.equal( effect.takeBudget().gaveWay, 1, "the 2049th visual gave way" );
	assert.equal( effect.takeBudget().gaveWay, 0, "each call consumes the count" );
	effect.dispose();
});

test("past the actor room the nearest effects draw, and the probe hears how many gave way", async () => {
	const { createAuxiliaryPresentation } = await import(
		"../../src/engine/runtime/characters/presentation-auxiliary.ts"
	);
	const { CHARACTER_ACTORS } = await import( "../../src/engine/foundation/animation/character-budget.ts" );
	const auxiliary = createAuxiliaryPresentation( () => 0 );
	const next = new Map();
	for ( let gid = 1; next.size < CHARACTER_ACTORS - 2; gid++ ) next.set( gid, { gid } );
	/** @type {( gid: number, x: number ) => any} */
	const effect = ( gid, x ) => ({
		gid,
		model: "fx",
		clip: "effect",
		time: 0,
		pose: { regionId: 257, x, y: 0, z: 0 }
	});
	const effectActors = [ effect( -1, 900 ), effect( -2, 1 ), effect( -3, 500 ), effect( -4, 2 ) ];
	const counts = {};
	auxiliary.presentStages(
		{ orbActors: [], effectActors, next, seconds: 0, animationHolders: [], player: { regionId: 257, x: 0, z: 0 } },
		{
			renderer: { setCharacterAssembly() {} },
			resources: { duration: () => 1 },
			effects: { animationModel: () => undefined, takeBudget: () => ({ actors: 4, gaveWay: 0 }) },
			probe: { characterCount: ( name, value = 1 ) => counts[name] = (counts[name] ?? 0) + value }
		}
	);
	assert.deepEqual( counts, { "effect-actors": 4, "effect-budget-gave-way": 0, "effect-actor-room-gave-way": 2 } );
	assert.equal( next.size, CHARACTER_ACTORS );
	assert.ok( next.has( -2 ) && next.has( -4 ), "the two nearest effects draw" );
	assert.ok( !next.has( -1 ) && !next.has( -3 ), "the two farthest give way" );
});

test("crowd casts keep independent slots and recycle the departed cast's draw only", async () => {
	const { createAuxiliaryPresentation } = await import(
		"../../src/engine/runtime/characters/presentation-auxiliary.ts"
	);
	const auxiliary = createAuxiliaryPresentation( () => 0 );
	const cast = ( gid, model = "fx" ) => ({
		gid,
		model,
		clip: "effect",
		time: .5,
		loop: true,
		scale: 1,
		pose: { regionId: 257, x: 0, y: 0, z: 0 }
	});
	let poolEffects = true;
	const present = ( ...effectActors ) => {
		const next = new Map(), clocks = new Map();
		auxiliary.presentStages(
			{
				orbActors: [],
				effectActors,
				next,
				seconds: 0,
				animationHolders: [],
				player: undefined,
				clocks,
				poolEffects
			},
			{
				renderer: { setCharacterAssembly() {} },
				resources: { duration: () => 1 },
				effects: {
					animationModel: () => undefined,
					takeBudget: () => ({ actors: effectActors.length, gaveWay: 0 })
				},
				probe: undefined
			}
		);
		return next;
	};
	const a = cast( -1 ), b = cast( -2 );
	const first = present( a, b );
	assert.notEqual( first.get( -1 ).model, first.get( -2 ).model );
	// A delayed RAF triggers an immediate publication between two
	// staged ones. Surviving batches must retain the same assembly.
	poolEffects = false;
	const c = cast( -4 );
	const recovery = present( b, a, c );
	assert.equal( recovery.get( -1 ), first.get( -1 ) );
	assert.equal( recovery.get( -2 ), first.get( -2 ) );
	poolEffects = true;
	const resumed = present( a, b, c );
	assert.equal( resumed.get( -4 ), recovery.get( -4 ) );
	assert.equal( resumed.get( -1 ), first.get( -1 ) );
	assert.equal( resumed.get( -2 ), first.get( -2 ) );
	const next = present( cast( -3 ), b );
	assert.equal( next.get( -3 ).model, first.get( -1 ).model );
	assert.equal( next.get( -3 ).gid, -3 );
	assert.equal( next.get( -2 ), first.get( -2 ) );
	assert.notEqual( present( cast( -3, "other" ) ).get( -3 ).model, next.get( -3 ).model );
});

test("a stage actor is kept while its source holds, and rebuilt when the source's model changes", async () => {
	const { createAuxiliaryPresentation } = await import(
		"../../src/engine/runtime/characters/presentation-auxiliary.ts"
	);
	const auxiliary = createAuxiliaryPresentation( () => 0 );
	const bindings = {
		renderer: { setCharacterAssembly() {} },
		resources: { duration: () => 1 },
		effects: { animationModel: () => undefined, takeBudget: () => ({ actors: 1, gaveWay: 0 }) },
		probe: undefined
	};
	const pose = { regionId: 257, x: 0, y: 0, z: 0 };
	const source = { gid: -1, model: "fx", clip: "effect", time: .5, loop: true, scale: 1, pose };
	const present = ( actor, clocks ) => {
		const next = new Map();
		auxiliary.presentStages(
			{
				orbActors: [],
				effectActors: [ actor ],
				next,
				seconds: 0,
				animationHolders: [],
				player: undefined,
				clocks
			},
			bindings
		);
		return next.get( -1 );
	};
	const firstClocks = new Map();
	const built = present( source, firstClocks );
	assert.equal( built.model, "effect:-1:fx" );
	assert.equal( firstClocks.get( built )?.time, .5, "the stage clock is the source's" );
	// The same source again, its clock advanced beside it: the same stage
	// actor, its entry carrying the new clock.
	const secondClocks = new Map( [ [ source, { time: 2 } ] ] );
	assert.equal( present( source, secondClocks ), built, "the stage actor is kept while its source holds" );
	assert.equal( secondClocks.get( built )?.time, 2 );
	// A source under a new model builds a new stage actor.
	const moved = { ...source, model: "fy" };
	const thirdClocks = new Map( [ [ moved, { time: 3 } ] ] );
	const rebuilt = present( moved, thirdClocks );
	assert.notEqual( rebuilt, built, "a changed model rebuilds the stage actor" );
	assert.equal( rebuilt.model, "effect:-1:fy" );
	assert.equal( thirdClocks.get( rebuilt )?.time, 3 );
});

test("arena effects displace only distant ordinary loot when the actor room is full", async () => {
	const { radians } = await import( "../../src/engine/foundation/math/angles.ts" );
	const { createAuxiliaryPresentation } = await import(
		"../../src/engine/runtime/characters/presentation-auxiliary.ts"
	);
	for ( const arena of [ false, true ] ) {
		const pose = { regionId: 257, x: 0, y: 0, z: 0, yaw: radians( 0 ) };
		const body = { model: "body", clip: "stand", time: 0, loop: true, scale: 1, pose };
		const next = new Map( Array.from( { length: 512 }, ( _, i ) => [ i + 1, { ...body, gid: i + 1 } ] ) );
		const loot = [ 510, 511, 512 ].map( gid => ({
			gid,
			refObjId: 99,
			name: "loot",
			kind: "npc",
			groundItem: { typeFlags: 0, goldAmount: 1, tint: 0 },
			regionId: 257,
			x: gid,
			y: 0,
			z: 0,
			heading: 0
		}) );
		const effectActors = [ -1, -2 ].map( gid => ({
			gid,
			model: "fx",
			clip: "effect",
			time: 0,
			loop: false,
			scale: 1,
			pose
		}) );
		const animationHolders = [ ...next.values() ].map( actor => ({ actor, sets: [] }) );
		const particleHolders = [ ...next.values() ].map( actor => ({ actor, particles: [] }) );
		createAuxiliaryPresentation( () => 0 ).presentStages(
			{
				orbActors: [],
				effectActors,
				next,
				seconds: 0,
				animationHolders,
				particleHolders,
				player: { regionId: 257, x: 0, z: 0 },
				arenaLoot: arena ? loot : undefined
			},
			{
				renderer: { setCharacterAssembly() {} },
				resources: { duration: () => 1 },
				effects: { animationModel: () => undefined, takeBudget: () => ({ actors: 2, gaveWay: 0 }) },
				probe: undefined
			}
		);
		assert.equal( next.size, 512, "the renderer bound stays fixed" );
		for ( const holder of [ ...animationHolders, ...particleHolders ] ) {
			assert.ok( next.has( holder.actor.gid ), "culled loot cannot leave a dangling emitter" );
		}
		assert.equal( next.has( -1 ) && next.has( -2 ), arena );
		assert.equal( next.has( 511 ) || next.has( 512 ), !arena, "only the farthest loot gives way" );
		for ( let gid = 1; gid <= 510; gid++ ) assert.ok( next.has( gid ), "bodies and the nearest loot remain" );
	}
});

test("in the shared actor room a near effect takes a far character's place; the player always stays", () => {
	const ranked = [ { priority: 0, distance: 900 }, { priority: 2, distance: 1 }, { priority: 2, distance: 25 } ];
	// Room 3: the player (always first), the character at 1, then the
	// effect at 4 beats the character at 25.
	assert.equal( sharedCharacterRoom( ranked, [ 4 ], 3 ), 2 );
	assert.equal( sharedCharacterRoom( ranked, [ 100 ], 3 ), 3, "a far effect leaves every character" );
	assert.equal( sharedCharacterRoom( ranked, [], 3 ), 3 );
	assert.equal( sharedCharacterRoom( ranked, [ 0, 0, 0 ], 3 ), 1, "the player keeps its slot" );
	/** @type {( gid: number, x: number ) => any} */
	const at = ( gid, x ) => ({ gid, regionId: 257, x, y: 0, z: 0 });
	const entities = [ at( 1, 0 ), at( 2, 1 ), at( 3, 5 ) ];
	let effects;
	const selection = createCharacterSelection( 3, () => effects );
	const anchor = { regionId: 257, x: 0, y: 0, z: 0, angle: 0 };
	assert.deepEqual( selection.select( entities, anchor, 1, undefined ).map( e => e.gid ), [ 1, 2, 3 ] );
	effects = [ 4 ];
	assert.deepEqual(
		selection.select( entities, anchor, 1, undefined ).map( e => e.gid ),
		[ 1, 2 ],
		"the effect at distance 2 outranks the character at distance 5"
	);
	effects = undefined;
	assert.deepEqual(
		selection.select( entities, anchor, 1, undefined ).map( e => e.gid ),
		[ 1, 2, 3 ],
		"off is the old rule"
	);
});
