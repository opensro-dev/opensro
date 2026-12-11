/*
===========================================================================

auxiliary-animation-particles.test.mjs - a wing handle fires its own kind-1 sets

The fairy wings (and the later Buffy wings) are auxiliary handles: their
own skeleton, socket and stand/run BANs. Their kind-1 particle sets key
those states (default:0 and default:7), so they fire on the handle's own
animation, exactly as a booth's sets do. Drives the shipped auxiliary
presenter; the bindings are fixtures, no GPU is needed.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { createAuxiliaryPresentation } = await import(
	"../../src/engine/runtime/characters/presentation-auxiliary.ts"
);
const { assembleEquipmentAppearance } = await import(
	"../../src/engine/foundation/animation/equipment-appearance.ts"
);
const { createActorTransforms } = await import(
	"../../src/engine/runtime/renderer/characters/actor-transforms.ts"
);
const { radians } = await import( "../../src/engine/foundation/math/angles.ts" );
const { clocked } = await import( "../../src/engine/foundation/animation/actor-clock.ts" );

const WING_GLB = "/assets/wings.glb";
const STAND_MS = 2000;
const WING_PROGRAM = "system\\avatar_fairy_m_wing_keep06.efp";

/*
================
standSet

One kind-1 set on default:0 (stand) with a root program at 1800 ms, as
buffy_male.bsr authors it.
================
*/
function standSet() {
	return {
		kind: 1,
		stateId: 0,
		animationSetName: "default",
		baseWords: [ 0, 1, 32, 0, 0, 0 ],
		entries: [ {
			effectPath: WING_PROGRAM,
			boneName: "",
			vector3c: [ 0, 0, 0 ],
			field00: 1,
			field4c: 1800,
			flag53: 0,
			flags50: [ 0, 0, 0 ]
		} ]
	};
}

/*
================
fixture

One player and one committed wing whose entry carries the kind-1 set,
its stand binding and its modifier-set record.
================
*/
function fixture( ready = () => true, sets = [ standSet() ] ) {
	let nextId = -1;
	const auxiliary = createAuxiliaryPresentation( () => nextId-- );
	const entity = { gid: 2, kind: /** @type {const} */ ("player"), appearanceState: [ 1, 0, 0 ], moving: false };
	const wing = {
		id: 11,
		entry: {
			glb: WING_GLB,
			parts: [],
			bone: "Bip01 Spine1",
			clips: [ "stand", "run" ],
			particleModifiers: sets,
			animationBindings: [ { set: "default", stateId: 0, clip: "stand" } ],
			modifierSets: [ { kind: 1, stateId: 0, animationSetName: "default", count: 1, firstBaseWord4: 0 } ]
		}
	};
	/** @type {Map<number, readonly import("../../src/engine/runtime/characters/internal/character-state").Auxiliary[]>} */
	const committedAuxiliary = new Map( [ [ entity.gid, [ wing ] ] ] );
	const bindings = {
		resourceFor: () => undefined,
		dress: {},
		resources: { ready, duration: () => STAND_MS / 1000 },
		ridesByRider: new Map(),
		riderModes: new Map(),
		committedAuxiliary
	};
	/*
	================
	step
	================
	*/
	function step( seconds, x = 0 ) {
		const owner = {
			gid: entity.gid,
			model: "/assets/body.glb",
			pose: { regionId: 257, x, y: 0, z: 0, yaw: radians( 0 ) },
			clip: "stand",
			time: 0,
			loop: true,
			scale: 1
		};
		/** @type {{ actor: any; sets: any[]; notifies?: any; }[]} */
		const animationHolders = [];
		const frame = {
			entities: [ entity ],
			seconds,
			next: new Map( [ [ owner.gid, owner ] ] ),
			clocks: new Map(),
			gameplay: null,
			localMover: () => false,
			castByActor: new Map(),
			actionLayersByActor: new Map(),
			particleHolders: [],
			animationHolders
		};
		auxiliary.step( /** @type {any} */ (frame), /** @type {any} */ (bindings) );
		const wingRow = [ ...frame.next.values() ].find( a => a.model === WING_GLB );
		assert.ok( wingRow, "the wing handle has an actor" );
		// Its model animation travels in the frame's clock table
		// (actor-clock.ts), as every reader of the row resolves it.
		return { animationHolders, wingRow, wingActor: clocked( wingRow, frame.clocks ), actors: frame.next };
	}
	return { step, bindings, wing, entity };
}

test("a wing handle's stand set is selected and dispatched on its own clock", () => {
	const f = fixture();
	f.step( 1 );
	const { animationHolders, wingRow, wingActor } = f.step( 2.9 );
	assert.equal( animationHolders.length, 1 );
	assert.equal( animationHolders[0].actor, wingRow );
	assert.equal( animationHolders[0].sets[0].particles[0].triggerMs, 1800 );
	const frame = wingActor.modelAnimation;
	assert.ok( frame, "the wing's model animation travels in its clock entry" );
	assert.deepEqual( frame.selected, { set: "default", state: 0 } );
	// The clock entry's type has no notifies; the check reads the object as data.
	assert.equal(
		/** @type {{ notifies?: unknown }} */ (frame).notifies,
		undefined,
		"events never ride the clock entry"
	);
	// 1.9 s of stand: the range the wing's step handed its holder reaches
	// past the 1800 ms key.
	const ranges = animationHolders[0].notifies.dispatch.flatMap( d => d.ranges );
	assert.ok( ranges.some( ( [from, to] ) => from <= 1800 && 1800 < to ), JSON.stringify( ranges ) );
});

test("the wing waits for its programs before its clock starts", () => {
	let resident = false;
	const f = fixture( () => resident );
	assert.equal( f.step( 1 ).animationHolders.length, 0 );
	assert.equal( f.step( 2 ).wingActor.modelAnimation, undefined );
	resident = true;
	assert.equal( f.step( 3 ).animationHolders.length, 1 );
});

test("a wing without kind-1 sets publishes no animation holder", () => {
	const f = fixture( () => true, [] );
	const { animationHolders, wingActor } = f.step( 1 );
	assert.equal( animationHolders.length, 0 );
	assert.equal( wingActor.modelAnimation, undefined );
});

test("both animated halves of a worn balloon use the moving wearer's current placement", () => {
	const f = fixture( () => true, [] );
	const right = { ...f.wing.entry, bone: "Bip01 Spine" };
	const left = { ...right, glb: "/assets/balloon-left.glb" };
	const { id } = f.wing;
	const appearance = assembleEquipmentAppearance( {
		resource: { codename: "CHAR_CH_MAN_ADVENTURER" },
		dress: {
			equipment: {
				[id]: {
					slot: null,
					avatarSlot: 6,
					armorClass: 0,
					thiefSuit: false,
					visualMask: 0,
					visualPriority: 0,
					model: "balloon",
					source: null,
					bodies: { CH_M: { glb: right.glb, parts: [], auxiliary: right } }
				}
			},
			avatarAuxiliary: { [id]: left }
		},
		equipment: [],
		avatars: [ { refObjId: id } ],
		hwanHair: false,
		mounted: false,
		weaponHidden: false,
		shieldHidden: false,
		attachmentsHidden: false,
		fortressIndex: -1,
		player: true,
		ownerless: false,
		committedWear: [],
		freezeWear: true
	} );
	assert.deepEqual( appearance.auxiliary.map( part => part.entry.glb ), [ right.glb, left.glb ] );
	f.bindings.committedAuxiliary.set( f.entity.gid, appearance.auxiliary );
	const idle = f.step( 1 ).actors, moved = f.step( 2, 42 ).actors;
	const heldWorld = Float32Array.of( 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 );
	const transforms = createActorTransforms(
		/** @type {any} */ ({ poseFor: () => null }),
		/** @type {any} */ ({
			retainedHolder: () => moved.get( f.entity.gid ),
			replay: () => heldWorld,
			attach: () => -1,
			jobOf: () => -1
		}),
		/** @type {any} */ ({ placed() {}, attached() {} })
	);
	const children = [ ...moved.values() ].filter( actor => actor.attachment );
	assert.equal( children.length, 2 );
	for ( const child of children ) {
		assert.equal( idle.get( child.gid )?.model, child.model );
		assert.deepEqual( child.attachment, {
			gid: f.entity.gid,
			bone: "Bip01 Spine",
			offset: [ 0, 0, 0 ],
			basis: "compound"
		} );
		const cache = new Map(), owner = moved.get( f.entity.gid );
		assert.ok( owner );
		const world = transforms.transformFor( child, moved, 257, cache );
		const parent = transforms.transformFor( owner, moved, 257, cache );
		assert.ok( world && parent );
		assert.notEqual( world[12], heldWorld[12] );
		assert.equal( world[12], parent[12] );
	}
});
