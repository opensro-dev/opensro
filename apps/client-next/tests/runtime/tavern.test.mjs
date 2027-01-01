import { defined } from "../helpers/defined.mjs";
import "../helpers/native-source-loader.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
const { TAVERN, decodeTavern, teaSteam } = await import( "../../src/engine/foundation/rendering/tavern.ts" );
const { minimapCoordinates } = await import( "../../src/engine/foundation/ui/hud-readouts.ts" );
const { tavernResident, tavernLine } = await import( "../../src/engine/foundation/gameplay/tavern.ts" );

test("Kali taps hit either side on wide and narrow screens, rebound and reset", async () => {
	const { silkTarget, createSilkTouch } = await import( "../../src/engine/foundation/animation/kali-touch.ts" );
	for ( const [w, h] of [ [ 916, 1021 ], [ 1920, 1080 ], [ 390, 844 ] ] ) {
		const unit = Math.min( w, h );
		assert.equal( silkTarget( w / 2 - .036 * unit, h / 2 + .019 * unit, w, h ), 0 );
		assert.equal( silkTarget( w / 2 + .053 * unit, h / 2 + .019 * unit, w, h ), 1 );
		assert.equal( silkTarget( w / 2, h * .2, w, h ), -1 );
	}
	const motion = createSilkTouch();
	motion.tap( 0, 10.96 );
	assert.ok( motion.sample( 11.04 )[0] < -.14 );
	assert.equal( motion.sample( 11.04 )[1], 0 );
	motion.tap( 1, 11.1 );
	assert.ok( motion.sample( 11.19 )[0] > 0 && motion.sample( 11.19 )[1] < 0 );
	assert.deepEqual( motion.sample( 13 ), [ 0, 0 ] );
	motion.reset();
	assert.deepEqual( motion.sample( 11.19 ), [ 0, 0 ] );
});
test("room effects animate within the allocated vertex buffers", () => {
	for ( const room of [ 0, 1, 2 ] ) {
		const fx = teaSteam( room ), before = fx.step( 0 ).slice(), after = fx.step( 2 );
		assert.ok( after.every( Number.isFinite ) );
		assert.ok( fx.mesh.indices.every( i => i < after.length / 3 ) );
		assert.notDeepEqual( before, after );
	}
});
test("Black Gull coordinates match the minimap", () => {
	assert.deepEqual( minimapCoordinates( TAVERN ), [ "X:4046", "Y:771" ] );
	assert.throws( () => decodeTavern( new ArrayBuffer( 12 ) ) );
});
test("only the two Black Gull residents get the local names and lines", () => {
	assert.equal( defined( tavernResident( 289601 ) ).name, "Barman Bram" );
	assert.equal( defined( tavernResident( 289602 ) ).name, "Courtesan Kali" );
	assert.ok( tavernLine( "SN_TAVERN_KALI" ) );
	assert.ok( tavernLine( "SN_TAVERN_BRAM" ) );
	assert.equal( tavernResident( 200001 ), undefined );
	assert.equal( tavernLine( "SN_SOME_OTHER_NPC" ), undefined );
});

const { innPoint, innLocal, innClip, roomAt, innRoute, roomPick } = await import(
	"../../src/engine/foundation/gameplay/tavern-walk.ts"
);
test("west entry, clear aisle, kitchen and stage match the new hall", () => {
	for (
		const [x, z, u, v, height] of [ [ -81, -17, -52, -17, 230 ], [ -52, -17, -29, -17, 230 ], [
			0,
			-14,
			-44,
			-14,
			230
		], [
			46,
			-22,
			46,
			-27,
			230
		], [ 32, -19, 39, -19, 234.3 ] ]
	) {
		const goal = innPoint( u, v, 0 );
		const end = innClip( innPoint( x, z, 230 ), goal );
		assert.ok( end );
		assert.equal( end.x, goal.x );
		assert.equal( end.z, goal.z );
		assert.equal( end.y, height );
	}
	for (
		const [x, z, u, v, h] of [ [ -52, -19.5, -44, -19.5, 230 ], [ 14, -17, 0, -17, 295 ], [
			-40,
			10,
			-40,
			26,
			230
		] ]
	) {
		const goal = innPoint( u, v, h );
		assert.notEqual( defined( innClip( innPoint( x, z, h ), goal ) ).x, goal.x );
	}
});
test("Black Gull can be entered, climbed, descended and left across sector boundaries", () => {
	let p = innPoint( 1, 21, 230 );
	function walk( exit ) {
		const route = innRoute( p, exit );
		assert.ok( route.length );
		for ( const dest of route ) {
			const goal = { ...dest, x: Math.trunc( dest.x ), z: Math.trunc( dest.z ) };
			const next = innClip( p, goal ) ?? goal;
			const a = innLocal( next ), b = innLocal( dest );
			assert.ok( Math.hypot( a.x - b.x, a.z - b.z ) < 2, JSON.stringify( { p, next, dest } ) );
			p = next;
		}
	}
	walk( false );
	assert.equal( roomAt( p ), 1 );
	walk( false );
	assert.equal( roomAt( p ), 2 );
	walk( false );
	assert.equal( roomAt( p ), 1 );
	walk( false );
	walk( true );
	assert.equal( roomAt( p ), 0 );
});
test("both doorways connect the furnished rooms to stairs and the front door", () => {
	for (
		const [x, z, h] of [
			[ 32, -19, 230 ],
			[ -52, -17, 230 ],
			[ -37, -9, 230 ],
			[ 52, -9, 230 ],
			[ -54, -9, 295 ],
			[ 54, -7, 295 ],
			[ 28, -20, 295 ],
			[ 14, -7, 295 ],
			[ -1, -42, 262.5 ]
		]
	) {
		for ( const exit of [ false, true ] ) {
			let p = innPoint( x, z, h );
			const path = innRoute( p, exit );
			assert.ok( path.length, JSON.stringify( { x, z, h, exit } ) );
			for ( const goal of path ) {
				const wire = { ...goal, x: Math.trunc( goal.x ), z: Math.trunc( goal.z ) };
				p = defined( innClip( p, wire ) );
				assert.ok( p && p.x === wire.x && p.z === wire.z, JSON.stringify( { x, z, h, exit, goal, p } ) );
			}
			assert.equal( roomAt( p ), exit ? 0 : h >= 262.5 ? 1 : 2 );
		}
	}
});
test("walls, stair rails and furniture stop through-clicks", () => {
	for (
		const [a, b] of [ [ [ 0, 45, 87 ], [ 0, -80, 110 ] ], [ [ 14, -14, 295 ], [ 14, 20, 90 ] ], [
			[ -5, -42, 138 ],
			[ -5, -15, 230 ]
		], [ [ 0, -10, 230 ], [ -49, -10, 230 ] ] ]
	) {
		const blocked = innClip( innPoint( a[0], a[1], a[2] ), innPoint( b[0], b[1], b[2] ) );
		assert.ok( blocked );
		assert.ok( Math.abs( innLocal( blocked ).z - b[1] ) > 1 || Math.abs( innLocal( blocked ).x - b[0] ) > 1 );
	}
	const p = innPoint( 4, -16, 230 );
	const q = roomPick( p, {
		terrainDepth: null,
		originRegion: p.regionId,
		ray: { start: [ p.x, 310, p.z ], delta: [ 0, -180, 0 ] }
	} );
	assert.ok( q );
	assert.equal( q.y, 230 );
});

test("berth and starboard walkway meet without a warp", async () => {
	const { pierRoute, berths, landingAt, dockingCourse, parked } = await import(
		"../../src/engine/foundation/gameplay/tavern-walk.ts"
	);
	const berth = berths()[0], plank = defined( landingAt( berth ) );
	const { captainPose } = await import( "../../src/engine/foundation/gameplay/ship-deck.ts" );
	const edge = captainPose( berth, {
		mode: "walk",
		wheel: 0,
		walking: false,
		yaw: Math.PI / 4,
		x: 51,
		z: 0,
		facing: 0
	}, 0 );
	assert.ok( Math.hypot( edge.x - plank.x, edge.z - plank.z, edge.y - plank.y ) < 1 );
	const approach = dockingCourse( innPoint( 36, 82, 50 ) );
	assert.ok( approach.length >= 3 );
	assert.ok( parked( defined( approach.at( -1 ) ) ) );
	for ( const start of [ innPoint( -81, -17, 230 ), innPoint( -40, 26, 230 ), innPoint( 42, 12, 230 ) ] ) {
		let at = start;
		for ( const goal of pierRoute( start, true ) ) {
			at = defined( innClip( at, goal ) );
			assert.equal( at.x, goal.x );
			assert.equal( at.z, goal.z );
		}
		assert.ok( Math.abs( innLocal( at ).z - 139.8 ) < .01 );
	}
	let p = plank;
	for ( const out of [ false, true ] ) {
		for ( const goal of pierRoute( p, out ) ) {
			p = defined( innClip( p, goal ) );
			assert.ok( p && Math.abs( goal.y - p.y ) < .01 );
		}
	}
	assert.ok( Math.abs( innLocal( p ).z - 139.8 ) < .01 );
	const stop = innClip( innPoint( 14, 79, 140 ), innPoint( 48, 75, 0 ) );
	assert.ok( innLocal( defined( stop ) ).x <= 21.01 );
});

test("Kali requires exactly 69 in three valid darts and a double finish", async () => {
	const { throwAt, visit } = await import( "../../src/engine/foundation/gameplay/darts.ts" );
	const bull = throwAt( 0, 0 ),
		ten = throwAt( .5 * Math.sin( .6 * Math.PI ), -.5 * Math.cos( .6 * Math.PI ) ),
		nine = throwAt( -.5 * Math.sin( .3 * Math.PI ), -.5 * Math.cos( .3 * Math.PI ) );
	assert.deepEqual( [ bull.points, ten.points, nine.points ], [ 50, 10, 9 ] );
	assert.equal( visit( 501, [ bull, ten, nine ] ).quest, true );
	assert.equal( visit( 501, [ bull, ten, ten ] ).quest, false );
	assert.equal( visit( 70, [ bull, ten, nine ] ).left, 70 );
	assert.equal( visit( 69, [ bull, ten, nine ] ).bust, true );
	assert.equal( visit( 50, [ bull ] ).win, true );
	assert.equal( throwAt( 0, -103 / 170 ).points, 60 );
	assert.equal( throwAt( 0, -1.2 ).points, 0 );
});
const scene = await import( "../../src/engine/runtime/dart-scene.ts" );
const { viewProjection } = await import( "../../src/engine/foundation/rendering/world-math.ts" );
test("both physical boards line up with the pointer at landscape and portrait aspects", () => {
	for ( const room of [ 0, 1 ] ) {
		const stage = scene.beginDarts( 1, room, { width: 1000, height: 1000, close() {} }, () => {} );
		const region = stage.board.regionId;
		for ( const [width, height] of [ [ 1520, 840 ], [ 410, 750 ], [ 900, 900 ] ] ) {
			const matrix = viewProjection( scene.dartCamera( stage, region ), width / height );
			const { cx, cy, r } = scene.sightBox( width, height );
			for ( const [x, y] of [ [ 0, 0 ], [ .5, -.4 ], [ -1, 0 ], [ 0, 1 ] ] ) {
				const point = [
					...scene.inWorld( stage, region, x * scene.scoringRadius, -y * scene.scoringRadius, 0 ),
					1
				];
				const row = i => point.reduce( ( sum, value, j ) => sum + value * matrix[j * 4 + i], 0 );
				assert.ok( Math.abs( (1 + row( 0 ) / row( 3 )) * width / 2 - cx - x * r ) < .03 );
				assert.ok( Math.abs( (1 - row( 1 ) / row( 3 )) * height / 2 - cy - y * r ) < .03 );
			}
		}
		scene.endDarts();
	}
});
test("flight starts at the grip, arcs to the scoring point and lands exactly once", () => {
	/** @type {[number,number,number]} */
	const start = [ -7, -6, 25 ], hit = { x: .25, y: -.5 };
	assert.deepEqual( scene.trajectory( start, hit, 0 ), start );
	const end = scene.trajectory( start, hit, 1 );
	assert.deepEqual( end, [ scene.scoringRadius / 4, scene.scoringRadius / 2, -.2 ] );
	assert.ok( scene.trajectory( start, hit, .5 )[1] > (start[1] + end[1]) / 2 );
	const stage = scene.beginDarts( 1, 1, { width: 1000, height: 1000, close() {} }, () => {} );
	let count = 0;
	stage.shot = {
		hit,
		elapsed: 0,
		onLand() {
			count++;
		}
	};
	for ( let i = 0; i < 16; i++ ) scene.advanceDarts( stage.last + 50 );
	assert.equal( count, 0 );
	for ( let i = 0; i < 12; i++ ) scene.advanceDarts( stage.last + 50 );
	assert.equal( count, 1 );
	assert.equal( stage.shot, undefined );
	scene.endDarts();
});
test("the biped extends the elbow and returns to the ready pose", async () => {
	const { withDartThrow } = await import( "../../src/engine/foundation/animation/dart-throw.ts" );
	const nodes = [ "UpperArm", "Forearm", "Hand" ].map( ( bone, i ) => ({
		name: "Bip01 R " + bone,
		parent: i - 1,
		scale: [ 1, 1, 1 ],
		rotation: [ 0, 0, 0, 1 ],
		translation: [ 1, 0, 0 ]
	}) );
	const model = withDartThrow( { nodes, clips: [], images: [], primitives: [] } );
	assert.equal( withDartThrow( model ), model );
	const arm = model.clips[0].channels.find( c => c.node === 1 && c.path === "rotation" );
	assert.ok( arm );
	assert.ok( arm.values.every( Number.isFinite ) );
	assert.deepEqual( arm.values.slice( 0, 4 ), arm.values.slice( -4 ) );
	assert.notDeepEqual( arm.values.slice( 8, 12 ), arm.values.slice( 16, 20 ) );
});

test("timed releases encode signed board coordinates", async () => {
	const { aimOffset, shotData } = await import( "../../src/engine/foundation/gameplay/darts.ts" );
	const early = aimOffset( 0, 0 ), green = aimOffset( 0, 660 ), late = aimOffset( 0, 1100 );
	assert.equal( green.power, .6 );
	assert.ok( early.y > green.y && green.y > late.y );
	assert.notEqual( green.x, aimOffset( 270, 660 ).x );
	const word = shotData( -.75, .65 );
	assert.equal( word << 16 >> 16, -7500 );
	assert.equal( word >> 16, 6500 );
});

test("Kali animates the resident's rig and garment without changing the source", async t => {
	const { readFileSync, existsSync } = await import( "node:fs" );
	const { join } = await import( "node:path" );
	const file = join(
		process.env.SRO_GENERATED_ROOT ?? "",
		"client-public/assets/npc/npc/npc/rocmountainquest_youngwoman1.glb"
	);
	if ( !existsSync( file ) ) return t.skip( "Requires the local NPC assets" );
	const { withSilkMotion } = await import( "../../src/engine/foundation/animation/kali-motion.ts" );
	const { kaliDetail, kaliGarment, silkCache } = await import( "../../src/engine/foundation/rendering/kali.ts" );
	const bytes = readFileSync( file ), end = 20 + bytes.readUInt32LE( 12 );
	const glb = JSON.parse( bytes.subarray( 20, end ).toString() );
	const nodes = glb.nodes.map( n => ({ translation: [ 0, 0, 0 ], rotation: [ 0, 0, 0, 1 ], ...n, parent: -1 }) );
	nodes.forEach( ( n, i ) => n.children?.forEach( j => nodes[j].parent = i ) );
	const model = { nodes, clips: [], images: [], primitives: [] }, result = withSilkMotion( model );
	assert.equal( result.nodes, nodes );
	assert.equal( model.clips.length, 0 );
	const clip = defined( result.clips.at( -1 ) );
	for ( const c of clip.channels ) assert.ok( c.values.every( Number.isFinite ) );
	for ( const bone of [ "Bip01 L Hand", "Bip01 R Hand", "Bip01 Head" ] ) {
		const c = clip.channels.find( c => c.path === "rotation" && nodes[c.node].name === bone );
		assert.ok( c );
		assert.notDeepEqual( c.values.slice( 0, 4 ), c.values.slice( 96, 100 ) );
	}
	function read( i ) {
		const a = glb.accessors[i],
			b = glb.bufferViews[a.bufferView],
			type = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array, 5121: Uint8Array }[a.componentType];
		return new type(
			bytes.buffer,
			bytes.byteOffset + end + 8 + b.byteOffset + (a.byteOffset || 0),
			a.count * ({ VEC2: 2, VEC3: 3, VEC4: 4, SCALAR: 1 })[a.type]
		);
	}
	function geometry( part ) {
		const prim = glb.meshes[part].primitives[0], att = prim.attributes;
		return {
			transform: new Float32Array( 16 ),
			positions: read( att.POSITION ),
			uvs: read( att.TEXCOORD_0 ),
			joints: read( att.JOINTS_0 ),
			weights: read( att.WEIGHTS_0 ),
			normals: read( att.NORMAL ),
			indices: read( prim.indices )
		};
	}
	const g = geometry( 2 );
	const path = join( process.env.SRO_GENERATED_ROOT ?? "", "client-public/assets/black-gull-kali-v3.bin" );
	if ( existsSync( path ) ) {
		const data = Uint8Array.from( readFileSync( path ) ).buffer;
		const cache = silkCache( data );
		assert.ok( cache );
		assert.deepEqual(
			cache.images.map(
				p => [
					new DataView( p.buffer, p.byteOffset ).getUint32( 16 ),
					new DataView( p.buffer, p.byteOffset ).getUint32( 20 )
				]
			),
			[ [ 512, 512 ], [ 2048, 1024 ] ]
		);
		assert.equal( kaliDetail( g, 2, data.slice( 0, 20 ) ), g );
		for ( let part = 0; part < 4; part++ ) {
			const base = geometry( part ), hd = kaliDetail( base, part, data );
			assert.equal( hd.indices.length, base.indices.length * 16 );
			const reverse = indices =>
				indices.map( ( v, i ) => i % 3 === 0 ? v : indices[i % 3 === 1 ? i + 1 : i - 1] );
			const mirrored = kaliDetail( { ...base, indices: reverse( base.indices ) }, part, data );
			assert.deepEqual( mirrored.indices, reverse( hd.indices ) );
			for ( const key of [ "positions", "uvs" ] ) {
				assert.deepEqual( hd[key].slice( 0, base[key].length ), base[key] );
			}
			assert.ok( hd.normals && hd.weights );
			assert.ok( hd.normals.every( Number.isFinite ) );
			assert.ok( hd.indices.every( i => i < hd.positions.length / 3 ) );
			for ( let i = base.weights.length; i < hd.weights.length; i += 4 ) {
				assert.ok( Math.abs( hd.weights.slice( i, i + 4 ).reduce( ( a, b ) => a + b, 0 ) - 1 ) < 1e-5 );
			}
			const outfit = kaliGarment( base, part, data );
			if ( part === 2 || part === 3 ) {
				// Each Blender hand has a palm and five 14-ring fingers.
				const sign = part === 3 ? 1 : -1;
				const start = outfit.mesh.positions.length / 3 - 936;
				assert.ok( start >= hd.positions.length / 3 );
				const mirroredHand = kaliGarment( { ...base, indices: reverse( base.indices ) }, part, data );
				assert.deepEqual(
					mirroredHand.mesh.indices.slice( -5400 ),
					reverse( outfit.mesh.indices.slice( -5400 ) )
				);
				const handStep = defined( outfit.step );
				assert.ok( outfit.mesh.joints );
				const open = handStep( 1.6 + (part === 2 ? .18 : 0) ).slice(), closed = handStep( 3 ).slice();
				const joint = outfit.mesh.joints[4 * start];
				assert.equal( nodes[glb.skins[0].joints[joint]].name, "Bip01 " + (sign === 1 ? "L" : "R") + " Hand" );
				const a = glb.accessors[glb.skins[0].inverseBindMatrices], b = glb.bufferViews[a.bufferView];
				const inv = new Float32Array(
					bytes.buffer,
					bytes.byteOffset + end + 8 + (b.byteOffset || 0) + (a.byteOffset || 0) + 64 * joint,
					16
				);
				const starts = [];
				for ( let digit = 0; digit < 5; digit++ ) {
					const first = start + 96 + 168 * digit, tip = 3 * (first + 160);
					assert.ok( outfit.mesh.indices.includes( first ) );
					let gap = Infinity;
					for ( let i = first * 3; i < (first + 168) * 3; i += 3 ) {
						const local = [ 0, 1, 2 ].map( j =>
							inv[j] * closed[i] + inv[j + 4] * closed[i + 1] + inv[j + 8] * closed[i + 2] + inv[j + 12]
						);
						gap = Math.min( gap, Math.hypot( local[0] - 1.175, local[1] + sign * .168, local[2] + .367 ) );
					}
					if ( digit < 2 ) assert.ok( gap < .012, "thumb and index should touch the seam" );
					assert.notDeepEqual( open.slice( tip, tip + 3 ), closed.slice( tip, tip + 3 ) );
					for ( let k = 170; k < 215; k++ ) {
						const pose = handStep( k / 100 + (part === 2 ? .18 : 0) );
						if ( Math.hypot( ...[ 0, 1, 2 ].map( i => pose[tip + i] - open[tip + i] ) ) > .001 ) {
							starts.push( k );
							break;
						}
					}
				}
				assert.equal( new Set( starts ).size, 5 );
			}
			if ( part === 1 || part === 3 ) {
				const idle = kaliGarment( base, part, data, false );
				if ( part === 1 ) assert.deepEqual( idle.mesh.indices, hd.indices );
				assert.ok( idle.step );
				assert.notDeepEqual( idle.step( 7 ).slice(), idle.step( 8 ) );
			}
			if ( outfit.step ) {
				assert.deepEqual( outfit.step( 7 ).slice(), outfit.step( 11 ) );
				for ( const time of [ 0, 2.1, 3.8, 5, 6.5 ] ) assert.ok( outfit.step( time ).every( Number.isFinite ) );
			}
			if ( part === 2 ) {
				assert.ok( outfit.mesh.normals );
				const bodyStep = defined( outfit.step );
				const basePose = bodyStep( 8 ).slice();
				for ( const side of [ 0, 1 ] ) {
					const moved = bodyStep( 8, side ? [ 0, -.16 ] : [ -.16, 0 ] );
					let peak = 0;
					for ( let i = 0; i < hd.positions.length; i += 3 ) {
						const delta = moved[i + 1] - basePose[i + 1];
						if ( (hd.positions[i] < -.01 ? 0 : 1) !== side ) {
							assert.equal( delta, 0 );
							assert.equal( moved[i], basePose[i] );
						} else if ( Math.abs( delta ) > .14 ) assert.ok( Math.abs( moved[i] - basePose[i] ) > .045 );
						assert.equal( moved[i + 2], basePose[i + 2] );
						peak = Math.max( peak, Math.abs( delta ) );
					}
					assert.ok( peak > .15 && peak < .161 );
					assert.deepEqual( bodyStep( 8 ), basePose );
				}
				const fitted = bodyStep( 0 ).slice( 0, hd.positions.length );
				assert.ok( fitted[285 * 3 + 2] < hd.positions[285 * 3 + 2] - .2 );
				assert.ok( outfit.mesh.normals.every( Number.isFinite ) );
				for ( let i = 0; i < fitted.length; i += 3 ) {
					const y = hd.positions[i + 1], z = hd.positions[i + 2];
					if ( y <= 12.02 || y >= 13.61 || z >= .88 ) {
						assert.equal( fitted[i], hd.positions[i] );
					} else assert.ok( Math.abs( fitted[i] + .01 ) <= Math.abs( hd.positions[i] + .01 ) + 1e-6 );
					assert.equal( fitted[i + 1], hd.positions[i + 1] );
					assert.ok( fitted[i + 2] <= hd.positions[i + 2] );
				}
				const idleBody = kaliGarment( base, part, data, false ).mesh.positions;
				for ( const vertex of [ 258, 278, 323 ] ) {
					const k = 3 * vertex;
					assert.ok( fitted[k] < hd.positions[k] * .93 );
					assert.equal( idleBody[k], fitted[k] );
				}
				for ( const vertex of [ 120, 239, 266, 227, 257, 298, 245, 304 ] ) {
					const k = 3 * vertex;
					assert.equal( idleBody[k], hd.positions[k] );
					assert.equal( fitted[k], hd.positions[k] );
				}
				const left = bodyStep( 7 ).slice(), right = bodyStep( 9 ).slice();
				for ( const vertex of [ 68, 136, 226, 227 ] ) {
					const k = vertex * 3;
					assert.ok( right[k] - left[k] > .04 && right[k] - left[k] < .1 );
				}
				const span = pose => pose[227 * 3] - pose[226 * 3];
				assert.ok( Math.abs( span( left ) - span( right ) ) < .003 );
				assert.equal( left[239 * 3], right[239 * 3] );
				// The cloth release should cause one damped rebound, with a
				// delayed response on the opposite side and no forward growth.
				const troughs = [];
				for ( const side of [ -1, 1 ] ) {
					let best = Infinity, index = 0;
					for ( let j = 0; j < fitted.length; j += 3 ) {
						const d = Math.hypot( fitted[j] - side * .59, fitted[j + 1] - 12.61, fitted[j + 2] - 1.23 );
						if ( d < best ) {
							best = d;
							index = j + 1;
						}
					}
					assert.ok( best < .14 );
					const heights = Array.from(
						{ length: 211 },
						( _, i ) => bodyStep( i / 30 )[index] - fitted[index]
					);
					const low = Math.min( ...heights );
					troughs.push( heights.indexOf( low ) );
					assert.ok( low < -.085 && low > -.15 );
					assert.ok( Math.max( ...heights.slice( heights.indexOf( low ) + 1 ) ) > -.05 );
					assert.ok( Math.abs( heights[210] + .062 ) < .004 );
					assert.ok( Math.abs( heights[190] - heights[210] ) < .01 );
				}
				assert.ok( troughs[1] >= 126 && troughs[1] <= 131 );
				assert.ok( troughs[0] - troughs[1] >= 4 && troughs[0] - troughs[1] <= 7 );
				for ( const time of [ 0, 1.3, 3.8, 4.2, 4.3, 4.47, 5.1, 7, 10 ] ) {
					const pose = bodyStep( time );
					for ( let j = 0; j < fitted.length; j += 3 ) {
						assert.equal( pose[j + 2], fitted[j + 2] );
						assert.ok( Math.abs( pose[j + 1] - fitted[j + 1] ) < .15 );
					}
				}
			} else {
				for ( let i = 0; i < outfit.mesh.indices.length; i += 3 ) {
					assert.equal( new Set( outfit.mesh.indices.slice( i, i + 3 ) ).size, 3 );
				}
			}
		}
	}
	const original = g.positions.slice(), { mesh, step } = kaliGarment( g, 2 );
	assert.ok( step && mesh.joints );
	const first = step( 0 ).slice();
	// Check contact in posed model space, independent of the grip target formula.
	const { product, inverse } = await import( "../../src/engine/foundation/animation/biped-aim.ts" );
	function world( i, frame ) {
		if ( i < 0 ) return { q: new Float32Array( [ 0, 0, 0, 1 ] ), at: v => v };
		const p = world( nodes[i].parent, frame );
		const q = product(
			p.q,
			frame < 0 ? nodes[i].rotation : clip.channels[i * 2].values.slice( frame * 4, frame * 4 + 4 )
		);
		const base = p.at( nodes[i].translation );
		return {
			q,
			at: v =>
				Array.from( product( product( q, [ ...v, 0 ] ), inverse( q ) ) ).slice( 0, 3 ).map( ( x, j ) =>
					x + base[j]
				)
		};
	}
	const spine = nodes.findIndex( n => n.name === "Bip01 Spine1" );
	const rest = world( spine, -1 );
	for ( const s of [ 1, -1 ] ) {
		const hand = nodes.findIndex( n => n.name === "Bip01 " + (s === 1 ? "L" : "R") + " Hand" );
		const pin = first.findIndex( ( v, i ) =>
			i >= original.length && i % 3 === 0 && Math.abs( v - s * .51 ) < .04 &&
			Math.abs( first[i + 1] - 13.87 ) < .01 && Math.abs( first[i + 2] - .377 ) < .01
		);
		assert.ok( pin >= 0 );
		for ( let f = 72; f <= 156; f += 3 ) {
			const seam = step( f / 30 ).slice( pin, pin + 3 );
			const relative = seam.map( ( v, j ) => v - rest.at( [ 0, 0, 0 ] )[j] );
			const local = product( product( inverse( rest.q ), [ ...relative, 0 ] ), rest.q ).slice( 0, 3 );
			const point = world( spine, f ).at( local );
			const pad = world( hand, f ).at( [ 1.175, -s * .168, -.367 ] );
			const gap = Math.hypot( ...point.map( ( v, i ) => v - pad[i] ) );
			assert.ok( gap < .015, "hand " + s + " at frame " + f + " gap " + gap );
		}
	}
	// Only fabric held at the neckline may lift away from the torso.
	const front = positions => {
		let max = -Infinity;
		for ( let j = 2; j < positions.length; j += 3 ) max = Math.max( max, positions[j] );
		return max;
	};
	const limit = front( original ) + .05;
	for ( let frame = 0; frame <= 84; frame++ ) {
		const pose = step( frame / 12 );
		for ( let j = 0; j < original.length; j += 3 ) {
			assert.equal( pose[j + 2], first[j + 2] );
			assert.ok( Math.abs( pose[j + 1] - first[j + 1] ) < .15 );
			if ( first[j + 1] < 11.89 || first[j + 1] > 13.33 || first[j + 2] < .25 ) {
				assert.equal( pose[j + 1], first[j + 1] );
			}
		}
		for ( let j = 2; j < pose.length; j += 3 ) {
			if ( pose[j] <= limit ) continue;
			assert.ok( first[j - 1] > 12.85 && first[j - 1] < 14.1 && Math.abs( first[j - 2] ) < 1.17 );
			assert.ok( pose[j] < 1.68 );
		}
	}
	for ( const c of clip.channels ) {
		if ( c.path !== "rotation" ) continue;
		assert.deepEqual(
			c.values.slice( c.times.indexOf( 7 ) * 4, c.times.indexOf( 7 ) * 4 + 4 ),
			c.values.slice( -4 )
		);
	}
	assert.equal( mesh.positions.length / 3, mesh.joints.length / 4 );
	assert.ok( mesh.indices.every( i => i < mesh.positions.length / 3 ) );
	assert.notDeepEqual( first, step( 6 ) );
	assert.ok( step( 4.5 ).every( Number.isFinite ) );
	assert.deepEqual( first, step( 0 ) );
	assert.deepEqual( original, g.positions );
});
