import type { Harbour } from "@/engine/foundation/gameplay/harbour";
/*
===========================================================================
dart-draw.ts - Black Gull board, hand socket and steel darts.
Port-only, custom. Share meshes across world and close-up views.
===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import type { CharacterActor } from "@/engine/contracts/character";
import type { GeometryCommands, ImageCommands, GeometryDraw, ImageDraw } from "./internal/gpu-contract";
import { identity } from "@/engine/foundation/rendering/world-math";
import { worldDelta } from "@/engine/foundation/world/world-space";
import {
	faceRadius,
	closeView,
	roomView,
	scoringRadius,
	impact,
	inWorld,
	release,
	trajectory,
	type DartsScene,
	type Vector
} from "@/engine/foundation/gameplay/dart-geometry";

const material = { color: [ 1, 1, 1, 1 ] as const, alphaCutoff: .5, blend: false, doubleSided: true, unlit: true };
/*
================
face
================
*/
function face(): Geometry {
	const r = faceRadius;
	return {
		positions: new Float32Array( [ -r, r, 0, r, r, 0, r, -r, 0, -r, -r, 0 ] ),
		indices: new Uint32Array( [ 0, 1, 2, 0, 2, 3 ] ),
		uvs: new Float32Array( [ 0, 0, 1, 0, 1, 1, 0, 1 ] ),
		transform: identity(),
		instances: identity(),
		world: true,
		material
	};
}
/*
================
dart

Local +Z points from the steel tip back toward the flights.
================
*/
function dart( rival: boolean ): Geometry {
	const points: number[] = [], colors: number[] = [], indices: number[] = [];
	function quad( a: Vector, b: Vector, c: Vector, d: Vector, color: number, k = 1 ) {
		const n = points.length / 3;
		points.push( ...a, ...b, ...c, ...d );
		for ( let i = 0; i < 4; i++ ) {
			colors.push( (color >> 16) * k / 255, ((color >> 8) & 255) * k / 255, (color & 255) * k / 255, 1 );
		}
		indices.push( n, n + 1, n + 2, n, n + 2, n + 3 );
	}
	function lathe( from: number, to: number, r: number, s: number, color: number ) {
		const at = (
			i: number,
			z: number,
			w: number
		): Vector => [ Math.cos( i * Math.PI / 5 ) * w, Math.sin( i * Math.PI / 5 ) * w, z ];
		for ( let i = 0; i < 10; i++ ) {
			quad(
				at( i, from, r ),
				at( i + 1, from, r ),
				at( i + 1, to, s ),
				at( i, to, s ),
				color,
				.74 + .26 * Math.sin( i * Math.PI / 5 )
			);
		}
	}
	lathe( 0, 1.3, .018, .082, 0xd4e8f2 );
	lathe( 1.3, 1.65, .08, .19, 0xeec47c );
	for ( let i = 0; i < 10; i++ ) lathe( 1.65 + i * .18, 1.83 + i * .18, .19, .19, i % 2 ? 0xa35d28 : 0xffdc92 );
	lathe( 3.45, 3.8, .19, .09, 0xdab369 );
	lathe( 3.8, 7.3, .092, .08, 0x293133 );
	const tint = rival ? 0xe34831 : 0x26c4ae;
	for ( let i = 0; i < 4; i++ ) {
		const a = .48 + i * Math.PI / 2, x = Math.cos( a ), y = Math.sin( a );
		quad( [ 0, 0, 4.7 ], [ x * .75, y * .75, 6.1 ], [ x * .6, y * .6, 7.5 ], [ 0, 0, 7.2 ], tint, 1 - i * .09 );
		quad( [ x * .03, y * .03, 5.25 ], [ x * .74, y * .74, 6.31 ], [ x * .73, y * .73, 6.47 ], [
			x * .03,
			y * .03,
			5.45
		], 0xffdb83 );
	}
	return {
		positions: new Float32Array( points ),
		colors: new Float32Array( colors ),
		indices: new Uint32Array( indices ),
		material,
		world: true,
		instances: identity(),
		transform: identity()
	};
}
/*
================
matrix
================
*/
function matrix( stage: DartsScene, region: number, point: Vector, axis: Vector, scale: number ) {
	const m = identity(), [a, b, c] = axis, l = Math.hypot( a, b, c ), h = Math.hypot( a, c );
	const basis = [ [ c / h, 0, -a / h ], [ -a * b / (l * h), h / l, -c * b / (l * h) ], [
		a / l,
		b / l,
		c / l
	] ] as const;
	for ( const [i, [x, y, z]] of basis.entries() ) {
		m.set( [ -(x + z) * Math.SQRT1_2 * scale, y * scale, (z - x) * Math.SQRT1_2 * scale ], 4 * i );
	}
	m.set( inWorld( stage, region, ...point ), 12 );
	return m;
}
/*
================
createDartDraw
================
*/
export function createDartDraw( harbour?: Harbour ) {
	let board: GeometryDraw | undefined, texture: ImageDraw | undefined, owner: DartsScene | undefined;
	let darts: GeometryDraw[] = [], side = -1;
	function clear( gpu?: GeometryCommands | null, images?: ImageCommands | null ) {
		if ( board ) gpu?.release( board );
		if ( texture ) images?.release( texture );
		for ( const d of darts ) gpu?.release( d );
		darts = [];
		board = texture = owner = undefined;
	}
	return {
		clear,
		draw(
			stage: DartsScene | undefined,
			region: number,
			gpu: GeometryCommands,
			images: ImageCommands,
			rows: GeometryDraw[],
			hand?: CharacterActor["pose"] | null
		) {
			if ( owner !== stage ) clear( gpu, images );
			if ( !stage ) return;
			if ( !board ) {
				owner = stage;
				texture = images.upload( stage.image );
				board = gpu.upload( face(), texture );
			}
			const view = harbour?.scene?.focused ? closeView : roomView;
			board = gpu.updateInstances( board, matrix( stage, region, [ 0, view.lift, 0 ], [ 0, 0, 1 ], view.scale ) );
			rows.push( board );
			if ( side !== stage.player ) {
				for ( const d of darts ) gpu.release( d );
				darts = [];
				side = stage.player;
			}
			function show( index: number, p: Vector, axis: Vector ) {
				const draw = darts[index] ?? gpu.upload( dart( !!stage!.player ) );
				const next = gpu.updateInstances( draw, matrix( stage!, region, p, axis, view.dart ) );
				darts[index] = next;
				rows.push( next );
			}
			for ( const [i, m] of stage.marks.entries() ) {
				if ( Math.hypot( m.x, m.y ) > 1.25 ) continue;
				show( i, trajectory( [ 0, 0, 0 ], m, 1, view ), [ stage.player ? .2 : -.18, .24, .98 ] );
			}
			const shot = stage.shot;
			if ( shot && shot.elapsed >= impact ) return;
			let grip: Vector = [ stage.player ? 24 : -7, -8, 28 ];
			if ( hand ) {
				const [x, z] = worldDelta( stage.board, hand );
				grip = [ -(x + z) * Math.SQRT1_2, hand.y - stage.board.y, (z - x) * Math.SQRT1_2 ];
			}
			// The socket is at the wrist. Seat the barrel between the fingers
			// and rotate it towards the flight path as the elbow opens.
			grip[1] += .78;
			if ( !shot || shot.elapsed <= release || !shot.origin ) {
				const blend = shot ? Math.min( 1, Math.max( 0, (shot.elapsed - .34) / (release - .34) ) ) : 0;
				const dx = shot ? (grip[0] - shot.hit.x * scoringRadius * view.scale) / grip[2] : 0;
				const dy = shot ? (grip[1] - view.lift + shot.hit.y * scoringRadius * view.scale - 10) / grip[2] : 0;
				const axis: Vector = [ .31 * (1 - blend) + dx * blend, -.2 * (1 - blend) + dy * blend, 1 ];
				const length = 2.1 * view.dart / Math.hypot( ...axis );
				const tip: Vector = [ grip[0] - length * axis[0], grip[1] - length * axis[1], grip[2] - length ];
				if ( shot ) shot.origin = tip;
				if ( !shot || shot.elapsed <= release ) {
					if ( hand && stage.marks.length < 3 ) show( stage.marks.length, tip, axis );
					return;
				}
			}
			if ( !shot.origin ) return;
			const t = Math.max( 0, (shot.elapsed - release) / (impact - release) );
			const p = trajectory( shot.origin, shot.hit, t, view ),
				ahead = trajectory( shot.origin, shot.hit, Math.min( 1, t + .01 ), view );
			show( stage.marks.length, p, [ p[0] - ahead[0], p[1] - ahead[1], p[2] - ahead[2] ] );
		}
	};
}
