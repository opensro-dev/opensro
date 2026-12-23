/*
===========================================================================

enraged-berserk-aura.test.mjs - the Berserk aura on an Enraged unique

Port-only, custom (Experimental "Enraged Berserk aura"). Drives the shipped
effects owner with the native Berserk rows: the switch, the
wearer's codename, the loop stages alone, the monster's hand bone, the
status tint's priority, the immediate end, and a player's own Berserk
beside it. The catalogs are fixtures; no GPU is needed.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { defined } from "../helpers/defined.mjs";
const { createCharacterEffects } = await import( "../../src/engine/runtime/characters/effects/effects.ts" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );
const { effectScript } = await import( "../../src/engine/foundation/animation/effect-script.ts" );
const { enragedBerserk } = await import( "../../src/engine/foundation/animation/enraged-berserk.ts" );

const STR = "MOB_TK_BONELORD_ENRAGED_STR";
const YARKAN_HEIGHT = 4, TIMELESS = 1, FROZEN = 0x2, BURN = 0x8;
// skilleffect.txt, SYSTEM_CH_HWANMODE: phase, resource, bone, script.
const ROWS = /** @type {const} */ ([
	[ "ACT_S", "system/system_hwan_motion.efp", "Bip01", "" ],
	[ "ACT_L", "system/system_hwan_keep.efp", "Bip01 Spine", "SCT_MAT,64,16,0,140,32,0,1000" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 L UpperArm", "SCT_CHAR_SCALE,1.1,1000" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 R UpperArm", "" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 L HandMid", "" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 R Finger2", "" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 L Calf", "" ],
	[ "ACT_L", "system/system_hwan_keep_s.efp", "Bip01 R Calf", "" ],
	[ "DEACT", "system/system_hwan_disappear.efp", null, "" ]
]);
const RECORD = {
	overlap: false,
	stages: ROWS.map( ( [phase, resource, bone, script] ) => {
		const scripts = script ? script.split( "," ) : [];
		return {
			phase,
			resource,
			bone,
			scripts,
			script: effectScript( scripts ),
			action: phase === "ACT_L" ? "AT_LOOP" : "AT_ONE_FOLLOW",
			move: "MOV_NONE",
			startEvent: 0,
			count: 1,
			offset: [ 0, 0, 0 ],
			life: 0,
			sound: phase === "ACT_L" ? null : "player/hwan.wav",
			native: { slot: 0, attach: 0, trade: 0, kill: 0, scale: "CHAR_BASE", fadeInMs: 0 }
		};
	} )
};
const NATIVE_RED = effectScript( [ "SCT_MAT", "64", "16", "0", "140", "32", "0", "1000" ] );
// The linked record: the same seven stages with its own programs and tint.
const LINKED = {
	...RECORD,
	stages: RECORD.stages.map( stage => ({
		...stage,
		resource: stage.resource.replace( "hwan_", "hwan2link_" ),
		...(stage.script.kind === "material" ?
			{ script: effectScript( [ "SCT_MAT", "232", "99", "111", "255", "255", "255", "700" ] ) } :
			{})
	}) )
};
// MSKILL_RM_ROC_ATTACK10, the enraged Roc's tint.
const ROC_ORANGE = effectScript( [ "SCT_MAT", "170", "30", "0", "235", "155", "0", "1000" ] );

/*
================
fixture

The effects owner over the fixture catalogs. named is the named catalog.
================
*/
function fixture( named = /** @type {Record<string, any>} */ ({ SYSTEM_CH_HWAN2LINKMODE: LINKED }) ) {
	let serial = 0, tick = 0;
	const jobs = new Map();
	/** @type {any[]} */
	const sounds = [];
	const assets = {
		available: () => 4,
		request( url, _limit, decode ) {
			jobs.set(
				++serial,
				decode === "effects" ?
					{
						kind: "effects",
						catalog: url.includes( "named" ) ? named : { "-2147483648": RECORD }
					} :
					{
						kind: "bytes",
						buffer: new TextEncoder().encode(
							JSON.stringify( { format: "sro-skill-stage-models", models: {} } )
						).buffer
					}
			);
			return serial;
		},
		take( id ) {
			const result = jobs.get( id );
			jobs.delete( id );
			return result;
		},
		cancel: id => jobs.delete( id )
	};
	const effects = createCharacterEffects(
		/** @type {any} */ (assets),
		"http://fixture.invalid",
		event => sounds.push( event ),
		createPresentationRandom( 1 )
	);
	/*
	================
	frame

	One step over the entities, dt seconds after the last. abnormal is each
	gid's status mask.
	================
	*/
	function frame( entities, abnormal = {}, dt = .05 ) {
		tick += dt;
		const presented = entities.map( e => ({
			gid: e.gid,
			model: "/assets/body.glb",
			pose: { regionId: e.regionId, x: e.x, y: e.y, z: e.z, yaw: 0 },
			scale: 1.5,
			effectBaseScale: 1.5,
			height: 80,
			heightFactor: YARKAN_HEIGHT
		}) );
		const game = {
			casts: [],
			attachedEffects: [],
			vitals: entities.map( e => ({ gid: e.gid, hp: e.hp ?? 100, abnormal: abnormal[e.gid] ?? 0 }) )
		};
		const actors = effects.step(
			/** @type {any} */ (entities),
			/** @type {any} */ (game),
			tick,
			() => true,
			() => TIMELESS,
			[],
			undefined,
			/** @type {any} */ (presented)
		);
		assert.equal( effects.error(), null );
		return actors;
	}
	/** Steps until the catalogs are in, then returns the settled frame. */
	function settle( entities ) {
		for ( let i = 0; i < 6; i++ ) frame( entities );
		return frame( entities );
	}
	return { effects, frame, settle, sounds };
}

const mob = ( gid, codename, more = {} ) => ({
	gid,
	refObjId: 5002000 + gid,
	kind: "monster",
	codename,
	regionId: 257,
	x: 0,
	y: 0,
	z: 0,
	heading: 0,
	...more
});
const model = name => `system%2F${name}.efp`;
const worn = ( actors, gid ) => actors.filter( actor => actor.attachment?.gid === gid );

test("switched off: an Enraged unique keeps its present look", () => {
	const f = fixture(), boss = mob( 1, STR );
	assert.equal( worn( f.settle( [ boss ] ), 1 ).length, 0 );
	assert.equal( f.effects.appearance( 1 ).materialTint, undefined );
	f.effects.dispose();
});

test("on: the seven native loop effects, on monster bones, at the native size, silent", () => {
	const f = fixture(), boss = mob( 1, STR );
	f.effects.enragedAura( true );
	const actors = worn( f.settle( [ boss ] ), 1 );
	assert.deepEqual( actors.map( actor => actor.attachment?.bone ), [
		"Bip01 Spine",
		"Bip01 L UpperArm",
		"Bip01 R UpperArm",
		"Bip01 L Finger2",
		"Bip01 R Finger2",
		"Bip01 L Calf",
		"Bip01 R Calf"
	] );
	assert.ok( actors[0].model.includes( "system_hwan2link_keep.efp" ), actors[0].model );
	assert.ok( actors.every( actor => actor.loop && actor.scale === YARKAN_HEIGHT * 1.5 ) );
	assert.ok( !actors.some( actor => /motion|disappear/.test( actor.model ) ) );
	assert.equal( f.sounds.length, 0 );
	assert.equal( f.effects.appearance( 1 ).scale, 1, "the Berserk enlargement never applies" );
	f.effects.dispose();
});

test("the body tint is the enraged Roc's orange pulse", () => {
	const f = fixture(), boss = mob( 1, STR );
	f.effects.enragedAura( true );
	f.settle( [ boss ] );
	assert.equal( ROC_ORANGE.kind, "material" );
	const reds = [];
	for ( let i = 0; i < 60; i++ ) {
		f.frame( [ boss ] );
		reds.push( defined( f.effects.appearance( 1 ).materialTint )[0] );
	}
	const { from, to } = /** @type {any} */ (ROC_ORANGE);
	assert.ok( Math.abs( Math.min( ...reds ) - from[0] ) < .02 );
	assert.ok( Math.abs( Math.max( ...reds ) - to[0] ) < .02 );
	f.effects.dispose();
});

test("only the mapped references wear it: not the base unique, its summons, nor INT without the blue record", () => {
	const f = fixture(),
		others = [
			mob( 1, "MOB_TK_BONELORD" ),
			mob( 2, "MOB_TK_BONESOLDIER_ENRAGED_SUMMON" ),
			mob( 3, "MOB_TK_BONELORD_ENRAGED_INT" ),
			mob( 4, undefined )
		];
	f.effects.enragedAura( true );
	assert.equal( f.settle( [ ...others, mob( 5, STR ) ] ).filter( a => a.attachment?.gid !== 5 ).length, 0 );
	for ( const other of others ) assert.equal( f.effects.appearance( other.gid ).materialTint, undefined );
	f.effects.dispose();
});

test("a status colour shows over the aura's tint, which returns after it", () => {
	const f = fixture(), boss = mob( 1, STR );
	f.effects.enragedAura( true );
	f.settle( [ boss ] );
	const aura = defined( f.effects.appearance( 1 ).materialTint );
	assert.equal( aura[2], 0 );
	let status;
	for ( const mask of [ FROZEN, BURN ] ) {
		f.frame( [ boss ], { 1: mask } );
		const shown = defined( f.effects.appearance( 1 ).materialTint );
		if ( shown[2] !== 0 ) status = shown;
		f.frame( [ boss ] );
		assert.equal( defined( f.effects.appearance( 1 ).materialTint )[2], 0, "the aura's tint comes back" );
	}
	assert.ok( status, "a tinting status shows its own colour" );
	assert.equal( worn( f.frame( [ boss ] ), 1 ).length, 7 );
	f.effects.dispose();
});

test("death, despawn, a reset and the switch each end it in that frame, with no tail or sound", () => {
	const ends = {
		"life byte": f => f.frame( [ mob( 1, STR, { appearanceState: [ 2, 0, 0 ] } ) ] ),
		"zero hp": f => f.frame( [ mob( 1, STR, { hp: 0 } ) ] ),
		despawn: f => f.frame( [] ),
		reset: f => {
			f.effects.reset();
			return f.frame( [] );
		},
		"switch off": f => {
			f.effects.enragedAura( false );
			return f.frame( [ mob( 1, STR ) ] );
		}
	};
	for ( const [name, end] of Object.entries( ends ) ) {
		const f = fixture();
		f.effects.enragedAura( true );
		assert.equal( worn( f.settle( [ mob( 1, STR ) ] ), 1 ).length, 7 );
		assert.equal( end( f ).length, 0, name );
		assert.equal( f.effects.appearance( 1 ).materialTint, undefined, name );
		assert.equal( f.sounds.length, 0, name );
		f.effects.dispose();
	}
});

test("the aura returns on a unique met again, and its actors hold while it lives", () => {
	const f = fixture(), boss = mob( 1, STR );
	f.effects.enragedAura( true );
	const first = worn( f.settle( [ boss ] ), 1 ).map( actor => actor.gid );
	assert.deepEqual( worn( f.frame( [ boss ] ), 1 ).map( actor => actor.gid ), first );
	f.frame( [] );
	assert.equal( worn( f.frame( [ boss ] ), 1 ).length, 7 );
	f.effects.dispose();
});

test("INT wears the Blue Berserk record beside an orange STR, each its own colour", () => {
	const blue = {
		...RECORD,
		stages: RECORD.stages.map( stage => {
			const scripts = stage.scripts[0] === "SCT_MAT" ?
				[ "SCT_MAT", "17", "80", "150", "60", "90", "250", "700" ] :
				stage.scripts;
			return {
				...stage,
				resource: stage.resource.replace( "hwan_", "hwan2_" ),
				scripts,
				script: effectScript( scripts )
			};
		} )
	};
	const f = fixture( { SYSTEM_CH_HWAN2LINKMODE: LINKED, SYSTEM_CH_HWAN2MODE: blue } );
	f.effects.enragedAura( true );
	const actors = f.settle( [ mob( 1, STR ), mob( 2, "MOB_TK_BONELORD_ENRAGED_INT" ) ] );
	assert.equal( worn( actors, 1 ).length, 7 );
	assert.equal( worn( actors, 2 ).length, 7 );
	assert.ok( worn( actors, 1 ).every( actor => actor.model.includes( "system_hwan2link_" ) ) );
	assert.ok( worn( actors, 2 ).every( actor => actor.model.includes( "system_hwan2_" ) ) );
	const orange = defined( f.effects.appearance( 1 ).materialTint ),
		tint = defined( f.effects.appearance( 2 ).materialTint );
	assert.ok( orange[0] > orange[1] && orange[2] === 0 && tint[2] > tint[0] );
	f.effects.dispose();
});

test("every Enraged unique wears the seven effects on its own skeleton's bones", () => {
	// Each published model's biped and finger bone (its .glb nodes).
	const skeletons = {
		MOB_CH_TIGERWOMAN: [ "Bip03", "Finger2" ],
		MOB_OA_URUCHI: [ "Bip02", "Finger2" ],
		MOB_KK_ISYUTARU: [ "Bip02", "Finger2" ],
		MOB_TK_BONELORD: [ "Bip01", "Finger2" ],
		MOB_RM_TAHOMET: [ "Bip01", "Finger2" ],
		MOB_EU_KERBEROS: [ "Bip01", "Finger0" ],
		MOB_AM_IVY: [ "Bip01", "Finger2" ],
		MOB_TQ_NORTHGUARDIAN: [ "Bip01", "Finger2" ],
		MOB_TQ_SOUTHGUARDIAN: [ "Bip01", "Finger0" ],
		MOB_TQ_WESTGUARDIAN: [ "Bip01", "Finger0" ],
		MOB_TQ_EASTGUARDIAN: [ "Bip02", "Finger0" ]
	};
	const f = fixture( { SYSTEM_CH_HWAN2LINKMODE: LINKED, SYSTEM_CH_HWAN2MODE: LINKED } );
	f.effects.enragedAura( true );
	for ( const [unique, [biped, finger]] of Object.entries( skeletons ) ) {
		for ( const build of [ "STR", "INT" ] ) {
			const actors = f.settle( [ mob( 1, `${unique}_ENRAGED_${build}` ), mob( 2, unique ) ] );
			assert.deepEqual(
				worn( actors, 1 ).map( actor => actor.attachment?.bone ),
				[ "Spine", "L UpperArm", "R UpperArm", `L ${finger}`, `R ${finger}`, "L Calf", "R Calf" ]
					.map( bone => `${biped} ${bone}` ),
				`${unique} ${build}`
			);
			assert.equal( worn( actors, 2 ).length, 0, `${unique} itself` );
		}
	}
	f.effects.dispose();
});

test("a build without the record leaves the unique as it is", () => {
	const f = fixture( {} );
	f.effects.enragedAura( true );
	assert.equal( f.settle( [ mob( 1, STR ) ] ).length, 0 );
	assert.equal( f.effects.appearance( 1 ).materialTint, undefined );
	f.effects.dispose();
});

test("a player's own Berserk is the same with the switch on or off", () => {
	const player = mob( 9, undefined, { kind: "player", appearanceState: [ 1, 0, 1 ] } );
	const run = enabled => {
		const f = fixture();
		f.effects.enragedAura( enabled );
		// The catalogs are in before the player shows: the switch loads one
		// more, which would only start the player's pulse a frame later.
		f.settle( [ mob( 1, STR ) ] );
		const actors = worn( f.settle( [ player, mob( 1, STR ) ] ), 9 ).map( actor => ({
			model: actor.model,
			bone: actor.attachment?.bone,
			scale: actor.scale
		}) );
		const appearance = f.effects.appearance( 9 );
		f.effects.dispose();
		return { actors, tint: appearance.materialTint, scale: appearance.scale };
	};
	const on = run( true );
	assert.deepEqual( on, run( false ) );
	assert.ok( on.actors.some( actor => actor.bone === "Bip01 L HandMid" ), "the player keeps the native hand bone" );
	assert.equal( on.scale, Math.fround( 1.1 ) );
});

test("the three knobs move one thing each", () => {
	const native = /** @type {any} */ (RECORD),
		base = enragedBerserk( "", native, { bodyTint: 1, limbParticles: 1, mainAura: 1 } );
	const sizes = tuning => enragedBerserk( "", native, tuning ).record.stages.map( stage => stage.sizeFactor );
	assert.deepEqual( sizes( { bodyTint: 1, limbParticles: .5, mainAura: 1 } ), [ 1, .5, .5, .5, .5, .5, .5 ] );
	assert.deepEqual( sizes( { bodyTint: 1, limbParticles: 1, mainAura: .7 } ), [ .7, 1, 1, 1, 1, 1, 1 ] );
	assert.deepEqual( defined( base.tint ), NATIVE_RED );
	assert.equal(
		enragedBerserk( "", native, { bodyTint: 0, limbParticles: 1, mainAura: 1 } ).tint,
		null
	);
	const half = defined(
		enragedBerserk( "", native, { bodyTint: .5, limbParticles: 1, mainAura: 1 } ).tint
	);
	assert.ok( half.from[2] > .29 && half.from[2] < .3, "halfway back to the untinted material" );
	assert.equal( RECORD.stages.length, ROWS.length, "the native record is not changed" );
	assert.ok( !("sizeFactor" in RECORD.stages[1]) );
});

test("a debuff area is drawn at the server's radius, once per cast, whatever the switch", () => {
	for ( const enabled of [ false, true ] ) {
		const f = fixture(), boss = mob( 1, STR ), blue = mob( 2, "MOB_TK_BONELORD_ENRAGED_INT" );
		f.effects.enragedAura( enabled );
		const bursts = actors => actors.filter( actor => actor.model.includes( "blood_touch" ) );
		assert.equal( bursts( f.settle( [ boss, blue ] ) ).length, 0, "nothing before a cast" );
		f.effects.enragedBlast( 1, 130 );
		f.effects.enragedBlast( 2, 65 );
		const [red, azure] = bursts( f.settle( [ boss, blue ] ) );
		assert.ok( red.model.includes( "warlock_blood_touch_b" ) && azure.model.includes( "port_blood_touch_azure" ) );
		assert.ok( Math.abs( red.scale / azure.scale - 2 ) < 1e-6, "twice the radius, twice the size" );
		for ( let i = 0; i < 80; i++ ) f.frame( [ boss, blue ] );
		assert.equal( bursts( f.frame( [ boss, blue ] ) ).length, 0, "one cast, one burst" );
		f.effects.enragedBlast( 1, 130 );
		assert.equal( bursts( f.settle( [ boss, blue ] ) ).length, 1 );
		assert.equal( bursts( f.frame( [ { ...boss, hp: 0 }, blue ] ) ).length, 0, "it ends with its unique" );
		f.effects.dispose();
	}
});
