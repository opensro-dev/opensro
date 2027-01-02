import { harbourBytes, retryHarbourArt } from "@/engine/foundation/assets/harbour-art";
import type { CharacterChannel, CharacterModel } from "@/engine/contracts/character";
import type { Geometry } from "@/engine/contracts/geometry";
import { identity } from "../rendering/world-math";

type Bake = { channels: Record<string, Float32Array>; fingers: Float32Array; };
const fps = 24, duration = 12;
export function createPipa() {
	const frames = duration * fps + 1;
	let pending = false, start = 0;
	let keys: Bake | undefined;
	let pipaMesh: Geometry | undefined;

	function loadPipa( buffer: ArrayBuffer ) {
		const header = new DataView( buffer );
		if ( header.getUint32( 0, true ) !== 0x31504950 || header.getUint32( 4, true ) !== 14 ) {
			throw Error( "Invalid pipa header" );
		}
		const count = header.getUint32( 8, true ), size = header.getUint32( 12, true );
		let at = 16;
		function floats( n: number ) {
			const a = new Float32Array( buffer, at, n );
			at += 4 * n;
			return a;
		}
		const channels: Record<string, Float32Array> = Object.create( null );
		const decoder = new TextDecoder();
		for ( let i = 0; i < 14; i++ ) {
			const name = decoder.decode( new Uint8Array( buffer, at, 32 ) ).split( "\0" )[0]!;
			at += 32;
			channels[name] = floats( frames * (name === "Bip01" ? 3 : 4) );
		}
		const data = { channels, fingers: floats( 10 * frames ) };
		const positions = floats( count * 3 ),
			colors = floats( count * 4 ),
			indices = new Uint32Array( buffer, at, size );
		if (
			at + size * 4 !== buffer.byteLength || !positions.length || positions.length % 3 ||
			colors.length !== positions.length / 3 * 4 || indices.length % 3 ||
			indices.some( i => !Number.isInteger( i ) || i < 0 || i >= positions.length / 3 ) ||
			!positions.every( Number.isFinite ) || !colors.every( Number.isFinite ) ||
			data.fingers.length !== 10 * frames ||
			!data.fingers.every( v => Number.isFinite( v ) && v >= 0 && v <= 1 ) ||
			Object.keys( data.channels ).length !== 14 ||
			Object.entries( data.channels ).some( ( [name, v] ) =>
				v.length !== (name === "Bip01" ? 3 : 4) * frames || !v.every( Number.isFinite )
			)
		) throw Error( "Invalid Blender pipa take" );
		pipaMesh = {
			positions,
			colors,
			indices,
			instances: identity(),
			transform: identity(),
			world: true,
			material: { color: [ 1, 1, 1, 1 ], alphaCutoff: 0, blend: false, doubleSided: true, unlit: true }
		};
		keys = data;
		start = performance.now();
	}
	function pipaTime( now: number ) {
		if ( !keys && !pending && typeof window !== "undefined" ) {
			pending = true;
			void harbourBytes( "black-gull-pipa" )
				.then( loadPipa )
				.catch( error => {
					console.warn( "Pipa unavailable", error );
					retryHarbourArt( () => pending = false, 15000 );
				} );
		}
		return keys ? Math.max( 0, now - start ) / 1000 % duration : undefined;
	}
	function pipaCurl( time: number, part: number, digit: number ) {
		if ( !keys ) return;
		const frame = (time % duration) * fps, k = Math.floor( frame ), f = frame - k;
		const at = k * 10 + (part === 2 ? 0 : 5) + digit - 1;
		return keys.fingers[at]! * (1 - f) + keys.fingers[at + 10]! * f;
	}
	function withPipa( model: CharacterModel ): CharacterModel {
		if ( !keys || model.clips.some( c => c.name === "kali-pipa" ) ) return model;
		const times = Float32Array.from( { length: frames }, ( _, i ) => i / fps );
		const channels: CharacterChannel[] = [];
		for ( const [name, values] of Object.entries( keys.channels ) ) {
			const node = model.nodes.findIndex( n => n.name === name );
			if ( node === -1 ) return model;
			channels.push( {
				node,
				path: name === "Bip01" ? "translation" : "rotation",
				interpolation: "LINEAR",
				times,
				values: Float32Array.from( values )
			} );
		}
		return { ...model, clips: [ ...model.clips, { name: "kali-pipa", duration, channels } ] };
	}

	return {
		loadPipa,
		pipaTime,
		pipaCurl,
		withPipa,
		get pipaMesh() {
			return pipaMesh;
		}
	};
}
