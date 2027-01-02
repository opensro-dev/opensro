import type { CharacterModel, CharacterChannel } from "@/engine/contracts/character";
import { aim, product, inverse } from "./biped-aim";
export function withDartThrow( model: CharacterModel ): CharacterModel {
	if ( model.clips.some( c => c.name === "gull-throw" ) ) return model;
	const stand = model.clips.find( c => c.name === "stand" );
	const nodes = model.nodes;
	const rot = nodes.map( n => new Float32Array( n.rotation ) ), pos = nodes.map( n => [ ...n.translation ] );
	for ( const channel of stand?.channels ?? [] ) {
		if ( channel.path === "translation" ) pos[channel.node] = Array.from( channel.values.slice( 0, 3 ) );
		if ( channel.path === "rotation" ) rot[channel.node] = channel.values.slice( 0, 4 );
	}
	const find = ( suffix: string ) => nodes.findIndex( n => n.name.toLowerCase() === "bip01 r " + suffix );
	const upper = find( "upperarm" ), fore = find( "forearm" ), hand = find( "hand" );
	if ( upper < 0 || fore < 0 || hand < 0 ) return model;
	// Arm directions at address, wind-up, elbow drive, release and follow-through.
	const times = new Float32Array( [ 0, .17, .31, .405, .46, .57, .76, 1.16 ] );
	const humerus = [
		[ .23, .03, 1 ],
		[ .29, .08, 1 ],
		[ .38, .05, 1 ],
		[ .19, .17, 1 ],
		[ .1, .23, 1 ],
		[ .07, .05, 1 ],
		[ .2, -.25, 1 ],
		[ .23, .03, 1 ]
	];
	const radius = [
		[ -.16, 1, .28 ],
		[ .04, 1, -.38 ],
		[ .12, 1, -.71 ],
		[ -.18, 1, .44 ],
		[ -.12, .43, 1 ],
		[ -.11, -.23, 1 ],
		[ -.2, .06, 1 ],
		[ -.16, 1, .28 ]
	];
	const channels: CharacterChannel[] = [];
	const rotations = nodes.map( () => new Float32Array( times.length * 4 ) );
	for ( let k = 0; k < times.length; k++ ) {
		const global = new Map<number, Float32Array>();
		function solve( i: number ): Float32Array {
			if ( i < 0 ) return new Float32Array( [ 0, 0, 0, 1 ] );
			const prior = global.get( i );
			if ( prior ) return prior;
			const n = nodes[i]!, parent = solve( n.parent );
			let q: Float32Array = product( parent, rot[i]! );
			if ( i === upper ) q = aim( q, pos[fore]!, humerus[k]! );
			if ( i === fore ) q = aim( q, pos[hand]!, radius[k]! );
			if ( n.name === "Bip01 Spine1" ) {
				const twist = [ 0, -.045, -.1, .01, .065, .09, .04, 0 ][k]!;
				q = product( [ 0, Math.sin( twist ), 0, Math.cos( twist ) ], q );
			}
			if ( i === hand ) {
				const flick = [ 0, .03, .14, .12, 0, -.24, -.11, 0 ][k]!;
				q = product( [ Math.sin( flick ), 0, 0, Math.cos( flick ) ], q );
			}
			rotations[i]!.set( product( inverse( parent ), q ), 4 * k );
			global.set( i, q );
			return q;
		}
		nodes.forEach( ( _, i ) => solve( i ) );
	}
	for ( let i = 0; i < nodes.length; i++ ) {
		channels.push( { node: i, path: "rotation", interpolation: "LINEAR", times, values: rotations[i]! }, {
			node: i,
			path: "translation",
			interpolation: "LINEAR",
			times,
			values: new Float32Array( Array.from( times ).flatMap( () => pos[i]! ) )
		} );
	}
	return { ...model, clips: [ ...model.clips, { name: "gull-throw", duration: 1.16, channels } ] };
}
