/*
===========================================================================

stance-clip-turnover.test.mjs - a combat stance re-checks BAN admission

Native 8E5ADE holds the combat stance (state 6 of the weapon set, or
DEFAULT) for five seconds after a cast; 8E7150 resolves that state on
the caster's current model and installs nothing when the branch is
absent. actor-motion.ts caches the resolved stance motion and re-checks
its BAN admission every frame, so the base clip falls back while the
clip is unadmitted. The locomotion blend it leaves behind was not
re-checked: when a crowd pushed the caster out of the presented
selection, its body stopped being planned, the admitted catalogue
turned over (residency retirement plus a fresh decode, which holds
only the resident clips), and back in the selection the blend kept
fading the stance clip out on a body that no longer held it - the pose
evaluator played the rest pose and filed animation-clip-missing for
native:<set>:6 (the #4001 turnover, one publish path over from the
cast clocks #4007 fixed). The blend's stranded clips must fall back
with the base clip, and a retained steady decision must end while its
clips are unadmitted, as a cast clock re-checks its phases.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { presentationRig } = await import( "../helpers/presentation-fixture.mjs" );
const { createPresentationRandom } = await import( "../../src/engine/runtime/random/random.ts" );

const FILLERS = 520;
const CASTER = 2, TARGET = 3;
const STANCE_CLIP = "native:default:6";
const entity = ( gid, x, extra = {} ) => ({
	gid,
	refObjId: gid,
	kind: gid === 1 ? "local-player" : "player",
	tidWord: 0x26,
	regionId: 1,
	x,
	y: 0,
	z: 20,
	heading: 0,
	movementMode: 3,
	appearanceState: [ 1, 0, 0 ],
	...extra
});
const metadata = ( stateId, durationMs = 1000 ) => ({
	stateId,
	durationMs,
	loop: true,
	soundEvents: [],
	trackEvents: [],
	timeWarpCurve: { scale: 0, records: [] }
});
const identity = () => new Float32Array( [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] );
/*
================
ban

One BAN clip: two keys on the "root" bone, as in combat-stance.test.mjs.
================
*/
function ban() {
	const rows = [],
		u32 = n => {
			const b = Buffer.alloc( 4 );
			b.writeUInt32LE( n );
			rows.push( b );
		},
		text = s => {
			u32( Buffer.byteLength( s ) );
			rows.push( Buffer.from( s ) );
		};
	rows.push( Buffer.from( "JMXVBAN 0102" ) );
	u32( 0 );
	u32( 0 );
	text( "combat" );
	u32( 1000 );
	u32( 0 );
	u32( 0 );
	u32( 2 );
	u32( 0 );
	u32( 1000 );
	u32( 1 );
	text( "root" );
	u32( 2 );
	for ( let i = 0; i < 2; i++ ) {
		for ( const n of [ 0, 0, 0, 1, 0, 0, 0 ] ) {
			const b = Buffer.alloc( 4 );
			b.writeFloatLE( n );
			rows.push( b );
		}
	}
	const out = Buffer.concat( rows );
	return out.buffer.slice( out.byteOffset, out.byteOffset + out.byteLength );
}

test("a combat stance drops its stranded blend clips after the body catalogue turns over", () => {
	let next = 0;
	const pending = new Map(), requests = [];
	const clips = [ "stand", "walk", "run", "ride", "sit", "death", "skill_1" ];
	const states = Object.fromEntries(
		clips.map( name => [ name, metadata( name === "skill_1" ? 26 : 0 ) ] )
	);
	const json = value => ({ kind: "bytes", buffer: new TextEncoder().encode( JSON.stringify( value ) ).buffer });
	// One shared megabyte of geometry: every filler body costs a megabyte of
	// resident budget without the test allocating it five hundred times.
	const fillerGeometry = new Float32Array( 262143 );
	// The caster's own body, just under the single-source decode budget:
	// unselected and inactive, it is the body the cache retires.
	const casterGeometry = new Float32Array( 4188000 );
	const model = ( url = "" ) => ({
		nodes: [ { name: "root", parent: -1, translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], scale: [ 1, 1, 1 ] } ],
		clips: clips.map( name => ({ name, duration: 1, channels: [] }) ),
		images: [],
		primitives: [ {
			name: "mesh",
			node: 0,
			joints: [ 0 ],
			inverseBind: identity(),
			image: -1,
			geometry: {
				positions: url.endsWith( "/2.glb" ) ?
					casterGeometry :
					url.endsWith( "/3.glb" ) || /\/f\d+\.glb$/.test( url ) ?
					fillerGeometry :
					new Float32Array( 9 ),
				indices: new Uint32Array( [ 0, 1, 2 ] ),
				transform: identity()
			}
		} ]
	});
	const BAN_URL = "/assets/anim/stance.ban";
	const effects = {
		7: {
			clips: [],
			phaseClips: [ [], [], [ "skill_1" ] ],
			stages: []
		}
	};
	const assets = {
		available: () => 100000,
		/*
		================
		request
		================
		*/
		request( url, limit, decode ) {
			const id = ++next;
			pending.set( id, { url, decode } );
			requests.push( url );
			return id;
		},
		/*
		================
		cancel
		================
		*/
		cancel( id ) {
			pending.delete( id );
		},
		/*
		================
		take
		================
		*/
		take( id ) {
			const job = pending.get( id );
			if ( !job ) return null;
			pending.delete( id );
			if ( job.url.endsWith( ".ban" ) ) return { kind: "bytes", buffer: ban() };
			if ( job.decode === "effects" ) return { kind: "effects", catalog: effects };
			if ( job.decode === "character" || job.decode === "effect" ) {
				return { kind: "character", model: model( job.url ), images: [] };
			}
			if ( job.url.endsWith( "/anim/manifest.json" ) ) {
				return json( {
					models: {
						CHAR_2: {
							animationSets: { default: { 6: { ...metadata( 6 ), url: BAN_URL } } }
						}
					}
				} );
			}
			if (
				job.url.endsWith( "/data/skillAudioData.json" ) || job.url.endsWith( "/data/characterActionData.json" )
			) return json( { models: {} } );
			if ( job.url.endsWith( "/skillfx/manifest.json" ) ) {
				return json( { format: "sro-skill-stage-models", models: {} } );
			}
			if ( job.url.endsWith( "/itemdrop/manifest.json" ) ) {
				return json( { format: "sro-mission-itemdrop-models", models: {} } );
			}
			if ( job.url.endsWith( "/audio/effectsound.json" ) ) return json( { rules: [] } );
			return json( {
				models: [
					{ refObjId: 1, codename: "CHAR_1", glb: "/assets/1.glb", clips, animationStates: states },
					{ refObjId: CASTER, codename: "CHAR_2", glb: "/assets/2.glb", clips, animationStates: states },
					{ refObjId: TARGET, codename: "CHAR_3", glb: "/assets/3.glb", clips, animationStates: states },
					...Array.from( { length: FILLERS }, ( _, i ) => ({
						refObjId: 100 + i,
						codename: "CHAR_F" + i,
						glb: `/assets/f${i}.glb`,
						clips,
						animationStates: states
					}) )
				]
			} );
		}
	};
	const rig = presentationRig( {
		assets,
		random: createPresentationRandom( 1 ),
		play: () => {},
		port: characters => ({ setCharacterAnimation: characters.animation })
	} );
	const cast = () => ({
		token: 900,
		caster: CASTER,
		target: TARGET,
		skill: 7,
		damage: 0,
		fatal: false,
		results: [],
		receivedAtMs: 1000
	});
	const home = [
		entity( 1, 10 ),
		entity( CASTER, 5200 ),
		entity( TARGET, 30, { kind: "monster", tidWord: 0x46 } )
	];
	const crowd = [
		entity( 1, 10 ),
		entity( TARGET, 30, { kind: "monster", tidWord: 0x46 } ),
		...Array.from( { length: FILLERS }, ( _, i ) => entity( 100 + i, 100 + i * 9 ) ),
		entity( CASTER, 5200 )
	];
	/*
	================
	step
	================
	*/
	function step( time, casts, rows ) {
		rig.presentation.step(
			rows,
			{
				localGid: 1,
				pose: { ...rows.find( row => row.gid === 1 ), angle: 0 },
				inventory: [],
				casts,
				vitals: [],
				skills: [],
				moving: false
			},
			time,
			time * 1000
		);
		rig.prepare();
		return rig.characters.takeDegradations();
	}
	const banRequests = () => requests.filter( url => url.endsWith( ".ban" ) ).length;
	const casterGlbRequests = () => requests.filter( url => url.endsWith( "/2.glb" ) ).length;
	const casterRow = () => rig.actors.find( row => row.gid === CASTER );
	const casterStanceLayer = () => casterRow()?.layers?.some( layer => layer.clip === STANCE_CLIP ) ?? false;
	try {
		const seen = [];
		for ( let i = 0; i < 60; i++ ) seen.push( ...step( i / 100, [], home ) );
		// The cast forms and the stance's BAN is admitted on the caster's body.
		for ( let i = 0; i < 30; i++ ) seen.push( ...step( 1 + i / 100, [ cast() ], home ) );
		assert.equal( casterRow().clip, STANCE_CLIP, "stance published after admission" );
		assert.equal( banRequests(), 1, "one BAN fetch admitted the stance clip" );
		assert.equal( casterGlbRequests(), 1 );
		// A nearer crowd fills the presented selection: the caster leaves it
		// while its stance deadline runs, and its body catalogue turns over.
		for ( let i = 0; i < 250; i++ ) seen.push( ...step( 2 + i / 100, [ cast() ], crowd ) );
		// The crowd leaves; the caster is presented again inside the same
		// five-second stance. The fresh body does not hold the BAN clip yet:
		// on its first published frame the stance has fallen back to stand
		// with no stranded fade, and the load re-arms until it resumes.
		let firstReturn;
		for ( let i = 0; i < 60; i++ ) {
			seen.push( ...step( 5 + i / 100, [ cast() ], home ) );
			if ( !firstReturn && casterRow() ) {
				firstReturn = casterRow();
				assert.equal( firstReturn.clip, "stand", "stance falls back while the BAN is unadmitted" );
				assert.equal( casterStanceLayer(), false, "no layer names the clip the fresh body lacks" );
			}
		}
		assert.ok( firstReturn, "the caster is presented again" );
		assert.equal( casterGlbRequests(), 2, "the caster body turned over while unselected" );
		assert.equal( banRequests(), 2, "the stance re-armed the BAN on the fresh body" );
		assert.equal( casterRow().clip, STANCE_CLIP, "the stance resumed after re-admission" );
		assert.deepEqual(
			seen.filter( d => d.code === "animation-clip-missing" ),
			[],
			"no pose ever named a clip the current body does not hold"
		);
	} finally {
		rig.dispose();
	}
});
