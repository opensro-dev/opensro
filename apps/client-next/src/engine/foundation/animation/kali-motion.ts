/*
===========================================================================

kali-motion.ts - bake the Black Gull performance onto the resident's own rig

===========================================================================
*/
import type { CharacterModel, CharacterChannel } from "@/engine/contracts/character";
import { slerp } from "../math/pose-math";
import { aim, product, inverse } from "./biped-aim";

/*
================
phase
================
*/
export function phase( t: number, start: number, duration: number ) {
	const v = Math.max( 0, Math.min( 1, (t - start) / duration ) );
	return v * v * (3 - 2 * v);
}

// A short hold at contact, a controlled pull, then a soft release.
export function silkDraw( u: number ) {
	return .2 * phase( u, 2.18, 1.12 ) + .8 * phase( u, 2.75, 2.45 );
}

// In mesh space the two neckline corners (54/124) are weighted to Spine1.
// Both the cloth and the two-bone arm solve use the same moving constraint.
export function silkGrip( t: number, s: number ) {
	const u = t - (s === 1 ? 0 : .18), draw = silkDraw( u );
	const hold = phase( u, 1.66, .48 ) - phase( u, 5.25, .44 );
	const y = 13.87 - 2.14 * draw;
	const depth = .99 + .31 * phase( y, 11.66, .84 ) - .8 * phase( y, 12.96, 1.12 );
	return { x: -.01 + s * (.51 + .105 * draw), y, z: depth + .29 + .07 * (1 - draw), hold, draw };
}
function rotate( q: Float32Array, v: readonly number[] ) {
	return Array.from( product( product( q, [ ...v, 0 ] ), inverse( q ) ) ).slice( 0, 3 );
}
function axis( angle: number, index: number ) {
	const q = new Float32Array( [ 0, 0, 0, Math.cos( angle / 2 ) ] );
	q[index] = Math.sin( angle / 2 );
	return q;
}
/*
================
withSilkMotion

Work in the actor's rest space. Preserve the NPC's own lower-body stance,
fit the wrists to the straps and solve the elbows away from the torso.
================
*/
export function withSilkMotion( model: CharacterModel ): CharacterModel {
	if ( model.clips.some( c => c.name === "kali-silk" ) ) return model;
	const nodes = model.nodes, stand = model.clips.find( c => c.name === "stand" );
	const rotations: Float32Array[] = nodes.map( n => new Float32Array( n.rotation ) );
	const translations = nodes.map( n => [ ...n.translation ] );
	for ( const c of stand?.channels ?? [] ) {
		if ( c.path === "translation" ) translations[c.node] = Array.from( c.values.slice( 0, 3 ) );
		if ( c.path === "rotation" && !/UpperArm|Forearm|Hand|Finger|Clavicle/.test( nodes[c.node]!.name ) ) {
			rotations[c.node] = c.values.slice( 0, 4 );
		}
	}
	const arms = [ 1, -1 ].map( s => {
		const find = ( part: string ) => nodes.findIndex( n => n.name === "Bip01 " + (s === 1 ? "L " : "R ") + part );
		return { s, upper: find( "UpperArm" ), fore: find( "Forearm" ), hand: find( "Hand" ) };
	} );
	if ( arms.some( a => Math.min( a.upper, a.fore, a.hand ) < 0 ) ) return model;
	const spine = nodes.findIndex( n => n.name === "Bip01 Spine1" );
	if ( spine < 0 ) return model;
	function bind( i: number ): { q: Float32Array; pos: number[]; } {
		if ( i < 0 ) return { q: new Float32Array( [ 0, 0, 0, 1 ] ), pos: [ 0, 0, 0 ] };
		const n = nodes[i]!, p = bind( n.parent );
		return {
			q: product( p.q, n.rotation ),
			pos: rotate( p.q, [ ...n.translation ] ).map( ( v, j ) => v + p.pos[j]! )
		};
	}
	const rest = bind( spine );
	const times = Float32Array.from( { length: 331 }, ( _, i ) => i / 30 );
	const channels: CharacterChannel[] = [];
	const keys = nodes.map( () => new Float32Array( 4 * times.length ) );
	for ( const [k, t] of times.entries() ) {
		const targets = new Map<number, number[]>();
		const solved = new Map<number, Float32Array>();
		const palms = new Map<number, { q: Float32Array; weight: number; }>();
		// The last four seconds repeat. Finish the glance and head tilt before
		// the seam, leaving only periodic breathing and a small weight shift.
		const cycle = (t % 4) * Math.PI / 2, breath = Math.sin( cycle );
		const bow = phase( t, .68, 1.28 ) - phase( t, 3.9, 1.5 );
		const glance = phase( t, .18, 1.12 ) - phase( t, 1.9, 1.16 );
		const settle = phase( t, 4.65, 1.1 ) - phase( t, 5.85, 1.15 );
		for ( const { s, upper, fore, hand } of arms ) {
			const u = t - (s === 1 ? 0 : .18),
				reach = phase( u, .46, 1.58 ),
				draw = silkDraw( u ),
				relax = phase( u, 5.25, 1.49 );
			// Sweep around the torso on both passes. A straight blend between
			// endpoints takes the knuckles through the fabric on the way up.
			const liftArc = 4 * reach * (1 - reach), releaseArc = 4 * relax * (1 - relax);
			const drift = Math.sin( cycle + .35 * s ) * relax;
			const pin = silkGrip( t, s );
			// Measure from the animated shoulder, including clavicle lift and neck rotation.
			const torso = product( solve( spine ), inverse( rest.q ) );
			const target = rotate( torso, [ pin.x - rest.pos[0]!, pin.y - rest.pos[1]!, pin.z - rest.pos[2]! ] );
			for ( let i = upper; i !== spine && i >= 0; i = nodes[i]!.parent ) {
				const offset = rotate( solve( nodes[i]!.parent ), translations[i]! );
				for ( let j = 0; j < 3; j++ ) target[j] = target[j]! - offset[j]!;
			}
			const palm = product(
				torso,
				product( axis( Math.PI / 2 + s * (.44 + .13 * draw), 2 ), axis( .38 - .41 * draw, 1 ) )
			);
			const align = phase( u, .84, 1.03 ) - phase( u, 5.54, .99 );
			palms.set( hand, { q: palm, weight: align } );
			// Keep the web between the folded fingertips and thumb on the upper edge.
			const pad = rotate( palm, [ 1.175, -s * .168, -.367 ] );
			const x = s * (.57 * (1 - reach) + .66 * relax + .46 * liftArc + .57 * releaseArc + .065 * drift) +
					(target[0]! - pad[0]!) * (reach - relax),
				y = -4.85 * (1 - reach) - 4.81 * relax + (target[1]! - pad[1]!) * (reach - relax),
				z = 1.1 * (1 - reach) + .75 * relax + (target[2]! - pad[2]!) * (reach - relax) + 1.15 * liftArc +
					.85 * releaseArc + .1 * drift;
			const a = Math.hypot( ...translations[fore]! ), b = Math.hypot( ...translations[hand]! );
			const d = Math.min( a + b - .002, Math.hypot( x, y, z ) ), along = (a * a - b * b + d * d) / (2 * d);
			const pole = [ s * (1.18 - .78 * reach + .23 * draw), -1, -.38 ],
				norm = [ x, y, z ].map( v => v / Math.hypot( x, y, z ) );
			const dot = pole.reduce( ( sum, v, i ) => sum + v * norm[i]!, 0 );
			const side = pole.map( ( v, i ) => v - dot * norm[i]! );
			const elbow = norm.map( ( v, i ) =>
				v * along + side[i]! * Math.sqrt( Math.max( 0, a * a - along * along ) ) / Math.hypot( ...side )
			);
			targets.set( upper, elbow );
			targets.set( fore, [ x, y, z ].map( ( v, i ) => v - elbow[i]! ) );
			const turn = phase( u, .56, 1.48 ) - phase( u, 5.29, 1.36 );
			const curl = 4 * turn * (1 - turn);
			targets.set( hand, [
				-s * (.08 + .26 * turn + .11 * curl),
				-.94 + 1.7 * turn - .26 * draw * turn,
				.23 - .96 * turn + .62 * curl + .07 * drift
			] );
		}
		function solve( i: number ): Float32Array {
			if ( i < 0 ) return new Float32Array( [ 0, 0, 0, 1 ] );
			const prev = solved.get( i );
			if ( prev ) return prev;
			const node = nodes[i]!, parent = solve( node.parent );
			let q: Float32Array = product( parent, rotations[i]! );
			const limb = /^Bip01 ([LR]) (Clavicle|Finger[012]1?)$/.exec( node.name );
			if ( limb ) {
				const s = limb[1] === "L" ? 1 : -1, u = t - (s === 1 ? 0 : .18);
				if ( limb[2] === "Clavicle" ) {
					const rise = phase( u, .36, 1.45 ) - phase( u, 2.36, 2.97 );
					const roll = s * (.038 * rise + .004 * breath);
					q = product( [ 0, 0, Math.sin( roll ), Math.cos( roll ) ], q );
				} else {
					const finger = limb[2]!, distal = finger.length === 8;
					const delay = (distal ? .055 : 0) + (finger.startsWith( "Finger2" ) ? .035 : 0);
					const grip = phase( u, 1.73 + delay, .41 ) - phase( u, 5.23 + delay, .32 );
					if ( finger.startsWith( "Finger0" ) ) {
						q = product( axis( s * (distal ? .15 : .37) * grip, 2 ), q );
					} else {
						// Local Y curls toward the palm. The distal joint closes last.
						q = product( q, axis( (distal ? .83 : .44) * grip, 1 ) );
					}
				}
			}
			const target = targets.get( i );
			if ( target ) q = aim( q, node.name.endsWith( "Hand" ) ? [ 1, 0, 0 ] : translations[i + 1]!, target );
			const palm = palms.get( i );
			if ( palm ) slerp( q, palm.q, palm.weight, q );
			if ( node.name === "Bip01 Neck" ) {
				const nod = .03 * (phase( t, .47, 1.22 ) - phase( t, 3.8, 1.37 ));
				q = product( [ Math.sin( nod ), 0, 0, Math.cos( nod ) ], q );
			}
			if ( node.name === "Bip01 Spine1" || node.name === "Bip01 Head" ) {
				const h = node.name === "Bip01 Head";
				const pitch = h ?
					bow * .107 + .011 * Math.sin( cycle - .43 ) - .025 * settle :
					.014 * breath + .026 * bow;
				const twist = h ?
					-.107 + .034 * Math.cos( cycle ) + .09 * glance - .05 * settle :
					// Center the native stand pose for the front-facing camera.
					.107 + .014 * breath + .025 * glance;
				const tilt = h ? .041 * glance - .052 * settle + .009 * breath : .009 * Math.cos( cycle );
				q = product(
					[ 0, 0, Math.sin( tilt ), Math.cos( tilt ) ],
					product(
						[ 0, Math.sin( twist ), 0, Math.cos( twist ) ],
						product( [ Math.sin( pitch ), 0, 0, Math.cos( pitch ) ], q )
					)
				);
			}
			const local = product( inverse( parent ), q ), values = keys[i]!;
			if ( k && local.reduce( ( v, n, j ) => v + n * values[4 * k - 4 + j]!, 0 ) < 0 ) {
				for ( let j = 0; j < 4; j++ ) {
					local[j] = -local[j]!;
				}
			}
			values.set( local, k * 4 );
			solved.set( i, q );
			return q;
		}
		nodes.forEach( ( _, i ) => solve( i ) );
	}
	nodes.forEach( ( _, node ) => {
		channels.push( { node, path: "rotation", times, values: keys[node]!, interpolation: "LINEAR" }, {
			node,
			path: "translation",
			times: new Float32Array( [ 0, 11 ] ),
			values: new Float32Array( [ ...translations[node]!, ...translations[node]! ] ),
			interpolation: "LINEAR"
		} );
	} );
	return { ...model, clips: [ ...model.clips, { name: "kali-silk", duration: 11, channels } ] };
}
