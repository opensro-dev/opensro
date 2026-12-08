/*
===========================================================================

draw-shadow.mjs - what the GPU would hold for the character renderer's draws

The presentation harness hands the renderer no-op GeometryCommands, so a
replay records what the presentation published but not what the renderer
drew. A change that skips redundant work (a batch reused instead of
rebuilt, a write left out because nothing changed) must leave the drawn
state identical, while its call log rightly differs. This shadow keeps,
for every draw the renderer uploaded, the last bytes each per-draw write
gave it, and for every skeletal palette source the last revision the
skeleton pass was asked for. digest( output ) is one number for a frame:
the output draws in order, each with its shadowed state, and the palette
sources. Two trees whose digests match every frame drew the same thing.

===========================================================================
*/

// FNV-1a over 32-bit words: offset basis and prime.
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
// Per-draw writes whose last value is the draw's state (GeometryCommands
// members, internal/gpu-contract.ts), each with its data argument's index.
const DRAW_WRITES = [
	[ "updateMaterialColors", 1 ],
	[ "updateTextureFactor", 1 ],
	[ "updateEquipmentGlow", 1 ],
	[ "updateRowStates", 1 ],
	[ "updateTextureTransform", 1 ],
	[ "updateIndices", 1 ],
	[ "updatePositions", 1 ],
	[ "updateTransform", 1 ],
	[ "updateInstances", 1 ]
];

/*
================
hashWords

FNV-1a of a value: a typed array by its bytes as 32-bit words (a tail
byte by byte), a number, string or boolean by its text, an object by its
keys and values; seed chains hashes.
================
*/
export function hashWords( value, seed = FNV_OFFSET ) {
	let h = seed >>> 0;
	if ( ArrayBuffer.isView( value ) ) {
		const bytes = new Uint8Array( value.buffer, value.byteOffset, value.byteLength );
		const words = bytes.byteLength >> 2, view = new DataView( value.buffer, value.byteOffset, value.byteLength );
		for ( let i = 0; i < words; i++ ) h = Math.imul( h ^ view.getUint32( i * 4, true ), FNV_PRIME ) >>> 0;
		for ( let i = words * 4; i < bytes.byteLength; i++ ) h = Math.imul( h ^ bytes[i], FNV_PRIME ) >>> 0;
		return h;
	}
	if ( value === null || value === undefined || typeof value !== "object" ) {
		const text = String( value );
		for ( let i = 0; i < text.length; i++ ) h = Math.imul( h ^ text.charCodeAt( i ), FNV_PRIME ) >>> 0;
		return h;
	}
	for ( const key of Object.keys( value ).sort() ) h = hashWords( value[key], hashWords( key, h ) );
	return h;
}

/*
================
createDrawShadow

Wraps base (the harness's GeometryCommands) so every upload names a draw
and every per-draw write is remembered; returns the wrapped commands and
digest.
================
*/
export function createDrawShadow( base ) {
	const ids = new WeakMap(), states = new WeakMap(), palettes = new Map();
	let nextId = 1;
	const stateOf = draw => {
		let state = states.get( draw );
		if ( !state ) states.set( draw, state = {} );
		return state;
	};
	const geometry = { ...base };
	geometry.upload = ( ...args ) => {
		const draw = base.upload( ...args );
		ids.set( draw, nextId++ );
		return draw;
	};
	for ( const [name, at] of DRAW_WRITES ) {
		if ( !base[name] ) continue;
		geometry[name] = ( draw, ...rest ) => {
			stateOf( draw )[name] = hashWords(
				rest[at - 1] ?? null,
				hashWords( rest.slice( at ).map( String ).join( "," ) )
			);
			return base[name]( draw, ...rest );
		};
	}
	geometry.updateBones = ( draw, bones, revision ) => {
		stateOf( draw ).updateBones = revision === undefined ? hashWords( bones ) : hashWords( revision );
		return base.updateBones( draw, bones, revision );
	};
	geometry.presentParticles = ( draw, particles ) => {
		stateOf( draw ).presentParticles = hashWords( particles.count ?? 0 );
		return base.presentParticles( draw, particles );
	};
	if ( base.prepareGpuBones ) {
		geometry.prepareGpuBones = request => {
			palettes.set( request.source, request.revision );
			return base.prepareGpuBones( request );
		};
	}
	return {
		geometry,
		/*
		================
		digest

		One frame's drawn state: output draws in order with their state, then
		every palette source's revision in admission order.
		================
		*/
		digest( output ) {
			let h = FNV_OFFSET;
			for ( const draw of output ?? [] ) {
				h = hashWords( ids.get( draw ) ?? 0, h );
				h = hashWords( states.get( draw ) ?? null, h );
				h = hashWords( draw.instanceCount ?? 0, h );
			}
			for ( const revision of palettes.values() ) h = hashWords( revision, h );
			return h;
		}
	};
}
