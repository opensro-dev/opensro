import { harbourBytes, retryHarbourArt } from "@/engine/foundation/assets/harbour-art";
import type { CharacterChannel, CharacterModel } from "@/engine/contracts/character";
import type { Geometry } from "@/engine/contracts/geometry";
import { identity } from "../rendering/world-math";
import { aim, inverse, product } from "./biped-aim";

const frames = 217, fps = 24;
export function createDining() {
	let curves: Float32Array | undefined, loading = false;
	let utensils: Geometry[] = [];
	function loadDining( bytes: ArrayBuffer ) {
		const view = new DataView( bytes );
		if ( view.getUint32( 0, true ) !== 0x314e4944 ) throw Error( "Invalid dining motion" );
		const keys = new Float32Array( bytes, 4, frames * 6 );
		let at = 4 + keys.byteLength;
		const props: Geometry[] = [];
		for ( let i = 0; i < 3; i++ ) {
			const count = view.getUint32( at, true ), size = view.getUint32( at + 4, true );
			at += 8;
			const positions = new Float32Array( bytes, at, count * 3 );
			at += positions.byteLength;
			const colors = new Float32Array( bytes, at, count * 4 );
			at += colors.byteLength;
			const indices = new Uint32Array( bytes, at, size );
			at += indices.byteLength;
			if (
				!count || !size || size % 3 || indices.some( v => v >= count ) || !positions.every( Number.isFinite ) ||
				!colors.every( Number.isFinite )
			) throw Error( "Invalid dining prop" );
			props.push( {
				positions,
				colors,
				indices,
				world: true,
				instances: identity(),
				transform: identity(),
				material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
			} );
		}
		if ( !keys.every( Number.isFinite ) || at !== bytes.byteLength ) throw Error( "Incomplete dining motion" );
		// Reuse the same grip and silhouettes. A spoonful of broth sits flat,
		// and the rice drink has a pale glaze and a milky surface.
		const liquid = props[2]!, cup = props[0]!;
		const broth = liquid.positions.slice();
		for ( let i = 1; i < broth.length; i += 3 ) broth[i] = .31 + (broth[i]! - .3) * .14;
		const amber = liquid.colors!.slice();
		for ( let i = 0; i < amber.length; i += 4 ) {
			amber[i + 1]! *= .59;
			amber[i + 2]! *= .19;
		}
		const milk = cup.colors!.slice();
		for ( let i = milk.length - 40 * 4; i < milk.length; i += 4 ) milk.set( [ .98, .91, .72, 1 ], i );
		props.push( { ...liquid, positions: broth, colors: amber }, { ...cup, colors: milk } );
		curves = keys;
		utensils = props;
	}
	function diningReady() {
		if ( !curves && !loading && typeof window !== "undefined" ) {
			loading = true;
			void harbourBytes( "black-gull-dining" ).then(
				loadDining
			)
				.catch( e => {
					console.warn( "Dining motion unavailable", e );
					retryHarbourArt( () => loading = false, 10000 );
				} );
		}
		return !!curves;
	}
	function diningControl( time: number, index: number ) {
		const k = Math.min( frames - 1, Math.max( 0, time * fps ) ),
			i = Math.min( frames - 2, Math.floor( k ) ),
			u = k - i;
		return curves ? curves[i * 6 + index]! * (1 - u) + curves[i * 6 + index + 6]! * u : 0;
	}
	function rotate( q: Float32Array, v: readonly number[] ) {
		return Array.from( product( product( q, [ ...v, 0 ] ), inverse( q ) ) ).slice( 0, 3 );
	}
	function pitch( v: number ) {
		return new Float32Array( [ Math.sin( v / 2 ), 0, 0, Math.cos( v / 2 ) ] );
	}

	// Solve the Blender wrist controls against the live biped. Player models
	// differ in shoulder span and forearm length even within the same region.
	function withDining( model: CharacterModel, clip: string ): CharacterModel {
		if ( !curves || model.clips.some( c => c.name === clip ) ) return model;
		const nodes = model.nodes;
		const find = ( part: string ) =>
			nodes.findIndex( n => n.name.toLowerCase() === ("Bip01" + part).toLowerCase() );
		const root = find( "" ), head = find( " Head" );
		const sides = [ -1, 1 ].map( s => {
			const bone = ( n: string ) => find( (s < 0 ? " R " : " L ") + n );
			return {
				s,
				upper: bone( "UpperArm" ),
				fore: bone( "Forearm" ),
				hand: bone( "Hand" ),
				thigh: bone( "Thigh" ),
				calf: bone( "Calf" ),
				foot: bone( "Foot" )
			};
		} );
		if (
			root < 0 || head < 0 || sides.some( b => Math.min( b.upper, b.fore, b.hand, b.thigh, b.calf, b.foot ) < 0 )
		) {
			return model;
		}
		function bind( i: number ): { q: Float32Array; p: number[]; } {
			if ( i < 0 ) return { q: new Float32Array( [ 0, 0, 0, 1 ] ), p: [ 0, 0, 0 ] };
			const n = nodes[i]!, parent = bind( n.parent );
			return {
				q: product( parent.q, n.rotation ),
				p: rotate( parent.q, n.translation ).map( ( v, j ) => v + parent.p[j]! )
			};
		}
		const rest = nodes.map( ( _, i ) => bind( i ) ), low = clip === "inn-cushion";
		const service = clip === "inn-service";
		// Sole clearance of the tray carrier at the seven keys of a quarter stride.
		const clearance = [ 0, .06, .23, .46, .63, .66, .68 ];
		const sampleCount = frames + 2 * fps;
		const times = Float32Array.from( { length: sampleCount }, ( _, i ) => i / fps );
		const rotations = new Map<number, Float32Array>(), hips = new Float32Array( 3 * sampleCount );
		for ( let k = 0; k < sampleCount; k++ ) {
			const t = k / fps, at = ( i: number ) => diningControl( t, i );
			const reach = service && t >= 3 && t <= 5 ? Math.sin( (t - 3) * Math.PI / 2 ) ** 2 : 0;
			const walk = service && t <= 1;
			// Transfer weight onto the planted foot. The wrists counter the
			// vertical bounce so the tray stays level through each stride.
			const phase = walk ? t * Math.PI * 2 : 0;
			const stride = Math.sin( phase );
			const quarter = Math.round( Math.asin( Math.abs( stride ) ) * 12 / Math.PI );
			const bob = .18 * stride * stride - clearance[quarter]!;
			const sit = service ? 0 : Math.min( 1, Math.max( 0, at( 4 ) ) );
			const gesture = t > 9 ? Math.sin( (t - 9) * Math.PI / 2 ) ** 2 : 0;
			const emphasis = gesture * Math.sin( (t - 9) * Math.PI * 2 );
			const breath = !service && t >= 7 ? Math.sin( Math.PI * (t - 7) ) : 0;
			const pose = new Map<number, Float32Array>();
			const set = ( i: number, q: Float32Array ) => {
				const parent = nodes[i]!.parent;
				const local = product( inverse( pose.get( parent ) ?? rest[parent]!.q ), q );
				const values = rotations.get( i ) ?? new Float32Array( sampleCount * 4 );
				if ( k && local.reduce( ( sum, v, j ) => sum + v * values[4 * k - 4 + j]!, 0 ) < 0 ) {
					for ( let j = 0; j < 4; j++ ) {
						local[j] = -local[j]!;
					}
				}
				values.set( local, k * 4 );
				rotations.set( i, values );
				pose.set( i, q );
			};
			const rootPos = nodes[root]!.translation;
			hips.set( [
				rootPos[0]! + .14 * stride + .08 * emphasis,
				bob + rootPos[1]! * (1 - sit) + (low ? 3.5 : 6.68) * sit,
				rootPos[2]! + .19 * gesture + .055 * breath
			], k * 3 );
			const glance = service ? .032 * stride : -.12 * gesture + .055 * emphasis + .024 * breath;
			const nod = service ? .08 + .21 * reach - .045 * bob : at( 5 ) + .14 * emphasis + .026 * breath;
			set(
				head,
				product(
					[ 0, Math.sin( glance / 2 ), 0, Math.cos( glance / 2 ) ],
					product( pitch( nod ), rest[head]!.q )
				)
			);
			for ( const { s, upper, fore, hand, thigh, calf, foot } of sides ) {
				const point = ( bone: number, child: number, target: number[] ) =>
					set( bone, aim( rest[bone]!.q, nodes[child]!.translation, target ) );
				if ( service ) {
					const step = s * stride;
					const lift = walk ? Math.max( 0, s * Math.cos( phase ) ) : 0;
					point( thigh, calf, [ .06 * s, -1, .52 * step + .26 * lift ] );
					point( calf, foot, [ 0, -1, .39 * step - .55 * lift ] );
				} else {
					point( thigh, calf, [ s * (low ? .87 : .24) * sit, -1 + sit * (low ? 1.06 : .86), sit ] );
					point( calf, foot, low ? [ -s * .95 * sit, -1 + .67 * sit, .14 * sit ] : [ 0, -1, .22 * sit ] );
				}
				set( foot, rest[foot]!.q );
				const shoulder = rest[upper]!.p, mouth = rest[head]!.p;
				const wrist = service ?
					[ s * 2.15 - .09 * stride, -3.65 - reach * .45 - .72 * bob, 3.8 + 1.65 * reach + .06 * stride ] :
					s < 0 ?
					[ at( 0 ), at( 1 ), at( 2 ) + 1.05 ] :
					[
						2.15 + gesture * .45 + .62 * emphasis,
						-5.6 + 2.18 * sit + gesture * 1.65 + .37 * emphasis,
						.85 + 2.32 * sit + .75 * gesture
					];
				const target = wrist.map( ( v, j ) => v + mouth[j]! - shoulder[j]! );
				const a = Math.hypot( ...nodes[fore]!.translation ), b = Math.hypot( ...nodes[hand]!.translation );
				const length = Math.hypot( ...target ), d = Math.min( length, a + b - .001 );
				const axis = target.map( v => v / length ), pole = [ s * .83, -1, -.55 ];
				const dot = pole.reduce( ( n, v, i ) => n + axis[i]! * v, 0 ),
					side = pole.map( ( v, i ) => v - dot * axis[i]! );
				const along = (a * a - b * b + d * d) / (2 * d),
					height = Math.sqrt( Math.max( 0, a * a - along * along ) );
				const elbow = axis.map( ( v, j ) => v * along + side[j]! * height / Math.hypot( ...side ) );
				point( upper, fore, elbow );
				point( fore, hand, axis.map( ( v, j ) => v * d - elbow[j]! ) );
				const angle = service ? -s * .65 : s < 0 ? .19 : -1.28 + .24 * gesture + .09 * emphasis;
				set(
					hand,
					product( pitch( !service && s < 0 ? -at( 3 ) : 0 ), [ 0, Math.sin( angle ), 0, Math.cos( angle ) ] )
				);
			}
		}
		const channels: CharacterChannel[] = [ {
			node: root,
			path: "translation",
			interpolation: "LINEAR",
			times,
			values: hips
		} ];
		for ( const [node, values] of rotations ) {
			channels.push( { node, path: "rotation", interpolation: "LINEAR", times, values } );
		}
		return { ...model, clips: [ ...model.clips, { name: clip, duration: 11, channels } ] };
	}

	return {
		loadDining,
		diningReady,
		diningControl,
		withDining,
		get utensils() {
			return utensils;
		}
	};
}
