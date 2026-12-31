/*
===========================================================================

portrait-lifecycle.test.mjs - empty preview work and borrowed resource retirement

Exercise the real character owner with observable GPU handles. Empty slots may
skip work only after their last borrowed model and uploads have been retired.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { geometryFake } from "../helpers/geometry-commands.mjs";
import assert from "node:assert/strict";
import test from "node:test";
const { createCharacters } = await import( "../../src/engine/runtime/renderer/characters/characters.ts" );
const { createPortrait } = await import( "../../src/engine/runtime/renderer/characters/portrait.ts" );
const { radians } = await import( "../../src/engine/foundation/math/angles.ts" );
const { effectProgramModel } = await import( "../../src/engine/foundation/assets/effect-programs.ts" );
const { modelParticleAttachment } = await import( "../../src/engine/foundation/animation/model-emission.ts" );

/*
================
fixture

Keep the real preview owner, replacing only its GPU device capabilities.
================
*/
function fixture() {
	const characters = createCharacters(), handles = new Set();
	let lastRoot, calls = 0, closes = 0, failRelease = false, actorTime = 0, actorTimes = new Map();
	/*
	================
	upload
	================
	*/
	function upload() {
		const handle = {};
		handles.add( handle );
		return handle;
	}
	/*
	================
	release
	================
	*/
	function release( handle ) {
		if ( failRelease ) {
			failRelease = false;
			throw Error( "injected retirement failure" );
		}
		assert.ok( handles.delete( handle ), "retired an absent handle" );
	}
	const geometry = geometryFake( { upload, release } );
	const images = /** @type {any} */ ({ upload, release });
	const preview = createPortrait( {
		...characters,
		/*
		================
		actors
		================
		*/
		actors( actors ) {
			actorTime = actors[0]?.time ?? 0;
			lastRoot = actors[0];
			actorTimes = new Map( actors.map( actor => [ actor.gid, actor.time ] ) );
			characters.actors( actors );
		},
		/*
		================
		prepare
		================
		*/
		prepare( ...args ) {
			calls++;
			return characters.prepare( ...args );
		}
	} );
	const transform = new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
	/** @type {import("../../src/engine/contracts/character.ts").CharacterModel} */
	const model = {
		nodes: [ {
			name: "Bip01 Head",
			parent: -1,
			translation: [ 0, 0, 0 ],
			rotation: [ 0, 0, 0, 1 ],
			scale: [ 1, 1, 1 ]
		} ],
		clips: [ { name: "stand", duration: 1, channels: [] } ],
		images: [ { width: 1, height: 1 } ],
		primitives: [ {
			name: "body",
			node: 0,
			image: 0,
			joints: [ 0 ],
			inverseBind: transform,
			geometry: {
				positions: new Float32Array( [ 0, 0, 0, 1, 0, 0, 0, 1, 0 ] ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform
			}
		} ]
	};
	const bitmap = /** @type {ImageBitmap} */ (/** @type {unknown} */ ({
		width: 1,
		height: 1,
		/*
		================
		close
		================
		*/
		close() {
			closes++;
		}
	}));
	const source = {
		model,
		images: [ bitmap ],
		actor: {
			gid: 1,
			model: "body",
			clip: "stand",
			time: 0,
			loop: true,
			scale: 1,
			pose: { regionId: 0, x: 0, y: 0, z: 0, yaw: radians( 0 ) }
		}
	};
	return {
		characters,
		preview,
		geometry,
		images,
		source,
		handles,
		calls: () => calls,
		closes: () => closes,
		actorTime: () => actorTime,
		root: () => lastRoot,
		timeOf: gid => actorTimes.get( gid ),
		/*
		================
		failNextRelease
		================
		*/
		failNextRelease() {
			failRelease = true;
		}
	};
}

test("empty portraits skip preparation after real model and GPU retirement, then re-borrow on re-entry", () => {
	const f = fixture();
	for ( let frame = 0; frame < 10; frame++ ) assert.deepEqual( f.preview.prepare( null, f.geometry, f.images ), [] );
	assert.equal( f.calls(), 0 );
	assert.equal( f.preview.prepare( f.source, f.geometry, f.images ).length, 1 );
	assert.ok( f.characters.hasModel( "body" ) );
	assert.equal( f.handles.size, 2 );
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.characters.hasModel( "body" ), false );
	assert.equal( f.characters.stats().draws, 0 );
	assert.equal( f.characters.stats().renderBytes, 0 );
	assert.equal( f.handles.size, 0 );
	const cleared = f.calls();
	for ( let frame = 0; frame < 10; frame++ ) f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.calls(), cleared );
	// Leaving and rejoining need not have a displayed empty frame in between.
	assert.equal( f.preview.prepare( f.source, f.geometry, f.images ).length, 1 );
	assert.equal( f.handles.size, 2 );
	f.preview.dispose( f.geometry, f.images );
	assert.equal( f.handles.size, 0 );
	assert.equal( f.closes(), 0, "borrowed world images stay open" );
});

test("appending portrait clips preserves geometry, borrowed images and the preview clock", () => {
	const f = fixture();
	const initial = f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 10 } );
	const handles = [ ...f.handles ];
	const clip = { name: "new-action", duration: 1, channels: [] };
	const extended = { ...f.source, model: { ...f.source.model, clips: [ ...f.source.model.clips, clip ] } };
	const next = f.preview.prepare( extended, f.geometry, f.images, { yaw: 0, seconds: 12 } );
	assert.equal( next[0], initial[0], "clip admission must not replace draw handles" );
	assert.deepEqual( [ ...f.handles ], handles );
	assert.equal( f.characters.stats().poseCreations, 0 );
	assert.equal( f.actorTime(), 2, "the preview clock must not restart on a new clip" );
	assert.equal( f.closes(), 0 );
	const switched = { ...extended, actor: { ...extended.actor, previewClip: "new-action" } };
	assert.equal( f.preview.prepare( switched, f.geometry, f.images, { yaw: 0, seconds: 13 } )[0], initial[0] );
	assert.equal( f.actorTime(), 3 );
	// A real skeleton replacement still follows the full resource lifecycle.
	const replaced = { ...extended, model: { ...extended.model, nodes: structuredClone( extended.model.nodes ) } };
	f.preview.prepare( replaced, f.geometry, f.images, { yaw: 0, seconds: 14 } );
	assert.equal( f.actorTime(), 0 );
	assert.ok( handles.every( handle => !f.handles.has( handle ) ) );
	f.preview.dispose( f.geometry, f.images );
	assert.equal( f.handles.size, 0 );
});

test("a body clip append cannot conceal replacement geometry on a retained portrait child", () => {
	const f = fixture();
	const child = { ...f.source, actor: { ...f.source.actor, gid: 2, model: "child" } };
	const source = { ...f.source, children: [ child ] };
	f.preview.prepare( source, f.geometry, f.images );
	const previous = [ ...f.handles ];
	const model = {
		...f.source.model,
		clips: [ ...f.source.model.clips, { name: "action", duration: 1, channels: [] } ]
	};
	const childModel = { ...child.model, primitives: structuredClone( child.model.primitives ) };
	f.preview.prepare( { ...source, model, children: [ { ...child, model: childModel } ] }, f.geometry, f.images );
	assert.ok( previous.every( handle => !f.handles.has( handle ) ) );
	assert.equal( f.characters.portraitSource( 2 )?.model, childModel );
	f.preview.dispose( f.geometry, f.images );
	assert.equal( f.handles.size, 0 );
});

test("failed retirement retries before empty work can be skipped", () => {
	const f = fixture();
	f.preview.prepare( f.source, f.geometry, f.images );
	f.failNextRelease();
	assert.throws( () => f.preview.prepare( null, f.geometry, f.images ), /injected retirement failure/ );
	assert.ok( f.characters.hasModel( "body" ) );
	assert.equal( f.handles.size, 2 );
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.characters.hasModel( "body" ), false );
	assert.equal( f.handles.size, 0 );
	const cleared = f.calls();
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.calls(), cleared );
	f.preview.dispose( f.geometry, f.images );
});

test("device invalidation forces an empty pass and restores a visible borrowed portrait", () => {
	const f = fixture();
	f.preview.invalidate();
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.calls(), 1 );
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.calls(), 1 );
	f.preview.prepare( f.source, f.geometry, f.images );
	assert.equal( f.handles.size, 2 );
	// Device destruction retires the old handles before a replacement device.
	f.handles.clear();
	f.preview.invalidate();
	assert.equal( f.preview.prepare( f.source, f.geometry, f.images ).length, 1 );
	assert.equal( f.handles.size, 2 );
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.handles.size, 0 );
	f.preview.invalidate();
	const before = f.calls();
	f.preview.prepare( null, f.geometry, f.images );
	f.preview.prepare( null, f.geometry, f.images );
	assert.equal( f.calls(), before + 1 );
	f.preview.dispose( f.geometry, f.images );
	assert.equal( f.closes(), 0 );
});

test("an unchanged HUD portrait reuses its draws until a drawing input changes, even in place", () => {
	const f = fixture();
	const tint = /** @type {[number, number, number]} */ ([ 1, 1, 1 ]);
	/** @type {import("../../src/engine/contracts/portrait.ts").PortraitSource & { actor: any }} */
	const source = { ...f.source, actor: { ...f.source.actor, materialTint: tint } };
	const first = f.preview.prepare( source, f.geometry, f.images );
	const prepared = f.calls();
	for ( let frame = 0; frame < 10; frame++ ) assert.equal( f.preview.prepare( source, f.geometry, f.images ), first );
	assert.equal( f.calls(), prepared, "a frozen HUD pose must not prepare again" );
	// Fields the HUD preview replaces cannot change its draws.
	source.actor.pose = { regionId: 9, x: 5, y: 6, z: 7, yaw: radians( 1 ) };
	source.actor.time = 42;
	f.preview.prepare( source, f.geometry, f.images );
	assert.equal( f.calls(), prepared );
	// An in-place edit of a drawing input is seen: the snapshot is an owned copy.
	tint[0] = 0.5;
	f.preview.prepare( source, f.geometry, f.images );
	assert.equal( f.calls(), prepared + 1 );
	f.preview.prepare( source, f.geometry, f.images );
	assert.equal( f.calls(), prepared + 1 );
	// Device invalidation and the animated doll path always prepare.
	f.preview.invalidate();
	f.preview.prepare( source, f.geometry, f.images );
	assert.equal( f.calls(), prepared + 2 );
	f.preview.prepare( source, f.geometry, f.images, { yaw: 0, seconds: 1 } );
	f.preview.prepare( source, f.geometry, f.images, { yaw: 0, seconds: 1 } );
	assert.equal( f.calls(), prepared + 4, "the inventory doll is never retained" );
	// invalidate() models a lost device, whose old handles are dropped rather
	// than released, so resource retirement is covered by the tests above.
	f.preview.dispose( f.geometry, f.images );
});

test("a fighter's world clock and skill light neither redraw nor reach the HUD portrait", () => {
	const f = fixture();
	/** @type {import("../../src/engine/contracts/portrait.ts").PortraitSource & { actor: any }} */
	const source = { ...f.source, actor: { ...f.source.actor } };
	const first = f.preview.prepare( source, f.geometry, f.images );
	const prepared = f.calls();
	assert.equal( f.root().clock, undefined, "the preview runs its own time" );
	assert.equal( f.root().pointLight, undefined, "a skill's light is the world entity's" );
	// A fight republishes both on most frames; the frozen HUD pose holds.
	for ( let frame = 0; frame < 10; frame++ ) {
		source.actor.clock = { at: frame, time: frame / 30 };
		source.actor.pointLight = { ambient: [ frame, 0, 0 ], diffuse: [ 0, frame, 0 ] };
		assert.equal( f.preview.prepare( source, f.geometry, f.images ), first );
	}
	assert.equal( f.calls(), prepared );
	f.preview.dispose( f.geometry, f.images );
});

test("a ranged fighter's spine aim twists neither the HUD portrait nor the inventory doll (#6113)", () => {
	const f = fixture();
	/** @type {import("../../src/engine/contracts/portrait.ts").PortraitSource & { actor: any }} */
	const source = { ...f.source, actor: { ...f.source.actor } };
	const first = f.preview.prepare( source, f.geometry, f.images );
	const prepared = f.calls();
	// A shooting fighter republishes its aim on most frames; the frozen HUD pose holds.
	for ( let frame = 0; frame < 10; frame++ ) {
		source.actor.boneRotation = { bone: "Bip01 Spine1", rotation: [ 0, Math.sin( frame ), 0, Math.cos( frame ) ] };
		assert.equal( f.preview.prepare( source, f.geometry, f.images ), first );
	}
	assert.equal( f.calls(), prepared );
	f.preview.prepare( source, f.geometry, f.images, { yaw: 0, seconds: 1 } );
	assert.equal( f.root().boneRotation, undefined, "the doll is its own character: the aim is the world entity's" );
	f.preview.dispose( f.geometry, f.images );
});

test("a retained HUD portrait keeps drawing from its own uploads after the world closes the borrowed image", () => {
	const f = fixture();
	const first = f.preview.prepare( f.source, f.geometry, f.images );
	const owned = f.handles.size;
	assert.ok( owned > 0, "the preview uploaded its own GPU copies" );
	// The world retires its bitmap; the source still lists the same object.
	f.source.images[0].close();
	assert.equal( f.closes(), 1 );
	assert.equal( f.preview.prepare( f.source, f.geometry, f.images ), first );
	assert.equal( f.handles.size, owned, "retained draws still name the preview's live handles" );
	f.preview.dispose( f.geometry, f.images );
	assert.equal( f.handles.size, 0 );
});

test("the viewer's mounted doll draws a linked ride; portraits never do", () => {
	const f = fixture();
	f.characters.borrowModel( "body", f.source.model, f.source.images );
	f.characters.borrowModel( "ride", f.source.model, f.source.images );
	const rider = { ...f.source.actor, mountedOn: 3 };
	const ride = { ...f.source.actor, gid: 3, model: "ride", pickOwner: 1 };
	// Seated (mode 0): the ride is the root and the rider stays on its saddle.
	f.characters.actors( [ rider, ride ] );
	const seated = f.characters.portraitSource( 1, true );
	assert.equal( seated?.actor.gid, 3 );
	assert.deepEqual( seated?.children?.map( child => [ child.actor.gid, child.actor.mountedOn ] ), [ [ 1, 3 ] ] );
	const portrait = f.characters.portraitSource( 1 );
	assert.equal( portrait?.actor.gid, 1 );
	assert.deepEqual( portrait?.children, [] );
	// Fixed or copying (modes 1 and 2): the rider stays the root, the ride beside it.
	f.characters.actors( [ f.source.actor, ride ] );
	const beside = f.characters.portraitSource( 1, true );
	assert.equal( beside?.actor.gid, 1 );
	assert.deepEqual( beside?.children?.map( child => child.actor.gid ), [ 3 ] );
	f.preview.dispose( f.geometry, f.images );
});

test("a doll wears its items' glows, never the world's skill and buff effects", () => {
	// Native dolls run RebuildCompositeModel (8EADC0) -> RefreshVisualAttachments
	// (8EAA90) -> ApplyWeaponGlow (8EA960): a rare weapon's itemrare effects
	// draw on the inventory doll and the viewer. Buff effects stay world-only.
	const f = fixture();
	const glowModel = effectProgramModel( "system/system_raretype_a_step1.efp" );
	const buffModel = effectProgramModel( "skill/buff_aura.efp" );
	for ( const model of [ "body", glowModel, buffModel ] ) {
		f.characters.borrowModel( model, f.source.model, f.source.images );
	}
	const attach = bone => ({ gid: 1, bone, root: false, offset: [ 0, 0, 0 ], basis: "bsr", modelScale: 1 });
	const glow = {
		...f.source.actor,
		gid: 9,
		model: glowModel,
		clip: "effect",
		attachment: attach( "equipment:6:EQ0:ai_end" ),
		deferredParticle: { offset: 0, lodHidden: false }
	};
	const buff = { ...f.source.actor, gid: 10, model: buffModel, clip: "effect", attachment: attach( "Bip01 Spine" ) };
	f.characters.actors( [ f.source.actor, glow, buff ] );
	const doll = f.characters.portraitSource( 1, true );
	assert.deepEqual( doll?.children?.map( child => child.actor.gid ), [ 9 ], "only the item glow follows the doll" );
	assert.equal(
		doll?.children?.[0]?.actor.deferredParticle,
		undefined,
		"the doll draws it without an occlusion query"
	);
	assert.equal( doll?.children?.[0]?.actor.attachment?.bone, "equipment:6:EQ0:ai_end" );
	f.preview.dispose( f.geometry, f.images );
});
test("a doll wears a mall avatar's worn aura on the wearer's own bones", () => {
	// Port-only, not native: a later mall avatar's aura (avatarEffects, the
	// Blue Soulknight's flames) rides a bare body bone, where a buff rides
	// too; the emitter marks it worn (model-emission.ts), so it follows the
	// doll and the leaderboard viewer while the buff stays in the world.
	const f = fixture();
	const auraModel = effectProgramModel( "system/avatar_m_bluesoulknight_a.efp" );
	const buffModel = effectProgramModel( "skill/buff_aura.efp" );
	for ( const model of [ "body", auraModel, buffModel ] ) {
		f.characters.borrowModel( model, f.source.model, f.source.images );
	}
	const aura = {
		...f.source.actor,
		gid: 9,
		model: auraModel,
		clip: "effect",
		attachment: modelParticleAttachment(
			1,
			{
				effectPath: "system/avatar_m_bluesoulknight_a.efp",
				bone: "Bip01 L Forearm",
				root: false,
				offset: [ 0, 0, 0 ]
			},
			1
		),
		deferredParticle: { offset: 0, lodHidden: false }
	};
	const buff = {
		...f.source.actor,
		gid: 10,
		model: buffModel,
		clip: "effect",
		attachment: { gid: 1, bone: "Bip01 L Forearm", root: false, offset: [ 0, 0, 0 ], basis: "bsr", modelScale: 1 }
	};
	f.characters.actors( [ f.source.actor, aura, buff ] );
	const doll = f.characters.portraitSource( 1, true );
	assert.deepEqual( doll?.children?.map( child => child.actor.gid ), [ 9 ], "only the worn aura follows the doll" );
	assert.equal( doll?.children?.[0]?.effect, true );
	f.preview.dispose( f.geometry, f.images );
});
test("a doll wears its avatar handle's own effects, never the world's skill and buff effects", () => {
	// An avatar dress's wings are an animated worn handle (8E9DD0, the item's
	// second handle): the dress's smoke is emitted onto the handle's actor,
	// and the composite the native doll rebuilds (8EAA90) carries it, as it
	// carries an equipment socket's glow (#4219).
	const f = fixture();
	const smokeModel = effectProgramModel( "system/avatar_devil_smoke.efp" );
	const buffModel = effectProgramModel( "skill/buff_aura.efp" );
	for ( const model of [ "body", "wings", smokeModel, buffModel ] ) {
		f.characters.borrowModel( model, f.source.model, f.source.images );
	}
	const wing = {
		...f.source.actor,
		gid: 2,
		model: "wings",
		attachment: { gid: 1, bone: "Bip01 Spine1", offset: [ 0, 0, 0 ], basis: "compound" }
	};
	const smoke = {
		...f.source.actor,
		gid: 3,
		model: smokeModel,
		clip: "effect",
		attachment: { gid: 2, bone: "Dummy_wing", root: false, offset: [ 0, 0, 0 ], basis: "bsr" },
		deferredParticle: { offset: 0, lodHidden: false }
	};
	const strut = {
		...f.source.actor,
		gid: 4,
		model: "body",
		attachment: { gid: 2, bone: "Dummy_wing", root: false, offset: [ 0, 0, 0 ], basis: "bsr" }
	};
	const buff = {
		...f.source.actor,
		gid: 10,
		model: buffModel,
		clip: "effect",
		attachment: { gid: 1, bone: "Bip01 Spine", root: false, offset: [ 0, 0, 0 ], basis: "bsr" }
	};
	f.characters.actors( [ f.source.actor, wing, smoke, strut, buff ] );
	const doll = f.characters.portraitSource( 1, true );
	assert.deepEqual(
		doll?.children?.map( child => child.actor.gid ),
		[ 2, 3 ],
		"the wing and its smoke follow the doll; the buff and the bare strut do not"
	);
	const part = doll?.children?.find( child => child.actor.gid === 3 );
	assert.equal( part?.effect, true );
	assert.equal( part?.actor.deferredParticle, undefined, "the doll draws it without an occlusion query" );
	f.preview.dispose( f.geometry, f.images );
});
test("a doll that was not drawn resumes its clock where it stopped, however long it was closed", () => {
	const f = fixture();
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 10 } );
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 11.5 } );
	assert.equal( f.actorTime(), 1.5 );
	// The renderer pauses the doll on every frame the window is closed.
	f.preview.pause();
	f.preview.pause();
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 4000 } );
	assert.equal( f.actorTime(), 1.5, "reopening must not replay the closed interval" );
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 4000.25 } );
	assert.equal( f.actorTime(), 1.75 );
});
test("a warmed doll starts its clock when the window first draws it, not at the session start", () => {
	const f = fixture();
	f.preview.warm( f.source, f.geometry, f.images );
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 5000 } );
	assert.equal( f.actorTime(), 0 );
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 5001 } );
	assert.equal( f.actorTime(), 1 );
});
test("a glow that appears on a long-drawn doll starts its own clock, not the doll's", () => {
	// Equipping a rare item attaches a fresh itemrare effect (ApplyWeaponGlow
	// 8EA960). Handing it the doll's age replayed that whole age in one frame.
	const f = fixture();
	const glowModel = effectProgramModel( "system/system_raretype_a_step1.efp" );
	f.characters.borrowModel( glowModel, f.source.model, f.source.images );
	/** @type {import("../../src/engine/contracts/portrait.ts").PortraitPart} */
	const glow = {
		actor: {
			...f.source.actor,
			gid: 9,
			model: glowModel,
			time: 7200,
			attachment: { gid: 1, bone: "equipment:6:EQ0:ai_end", root: false, offset: [ 0, 0, 0 ], basis: "bsr" }
		},
		model: f.source.model,
		images: f.source.images,
		effect: true
	};
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 10 } );
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 3610 } );
	const worn = { ...f.source, children: [ glow ] };
	f.preview.prepare( worn, f.geometry, f.images, { yaw: 0, seconds: 3611 } );
	assert.equal( f.actorTime(), 3601, "the body keeps the doll clock" );
	assert.equal( f.timeOf( 9 ), 0, "the new glow starts at its own zero" );
	f.preview.prepare( worn, f.geometry, f.images, { yaw: 0, seconds: 3611.5 } );
	assert.equal( f.timeOf( 9 ), 0.5 );
	// Missing for a frame (the world's particle budget), it is the same glow:
	// it keeps its own clock instead of restarting.
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 3612 } );
	f.preview.prepare( worn, f.geometry, f.images, { yaw: 0, seconds: 3613 } );
	assert.equal( f.timeOf( 9 ), 2 );
	// Taken off and worn again, the world hands it a new gid (model-emission.ts):
	// a fresh attachment that starts at its own zero once more.
	const rewornGlow = { ...glow, actor: { ...glow.actor, gid: 10 } };
	f.preview.prepare( f.source, f.geometry, f.images, { yaw: 0, seconds: 3614 } );
	f.preview.prepare( { ...f.source, children: [ rewornGlow ] }, f.geometry, f.images, { yaw: 0, seconds: 3620 } );
	assert.equal( f.timeOf( 10 ), 0 );
	f.preview.dispose( f.geometry, f.images );
});
