/*
===========================================================================

geometry-folds.test.mjs - a folded shader draws the whole shader's pixels

Uploads the same terrain, lightmap and scenery through two production
geometry owners. One draws with the folds (geometry-folds.ts), the other is
handed the whole shader for every draw. Every pixel must match, natively and
with each optional shading stage on.

===========================================================================
*/
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchProbeBrowser } from "../../../../scripts/lib/probeBrowser.mjs";
import { CLIENT_NEXT_BASE_URL } from "../../../../scripts/lib/probeEndpoints.mjs";

/*
================
captureFolds

Runs in the page. Returns how each scene's two images compare, the folds
its uploads asked for and the device's errors. The images stay in the page:
they are millions of values.
================
*/
async function captureFolds() {
	const { createGeometryResources } = await import( "/src/engine/runtime/renderer/device/geometry.ts" );
	const { createPipelines } = await import( "/src/engine/runtime/renderer/device/pipelines.ts" );
	const { viewProjection } = await import( "/src/engine/foundation/rendering/world-math.ts" );
	const { ENVIRONMENT_UNIFORM_BYTES } = await import( "/src/engine/runtime/renderer/device/environment-block.ts" );
	const adapter = await navigator.gpu.requestAdapter();
	if ( !adapter ) throw Error( "No WebGPU adapter" );
	const device = await adapter.requestDevice();
	const errors = [];
	device.addEventListener( "uncapturederror", event => errors.push( event.error.message ) );
	const size = 128, bytesPerRow = size * 4, format = "rgba8unorm", texels = 32;
	const environment = device.createBuffer( {
		size: ENVIRONMENT_UNIFORM_BYTES,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const attachment = ( target, usage ) => device.createTexture( { size: [ size, size ], format: target, usage } );
	const color = attachment( format, GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC );
	const depth = attachment( "depth24plus", GPUTextureUsage.RENDER_ATTACHMENT );
	const readback = device.createBuffer( {
		size: bytesPerRow * size,
		usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
	} );
	// One repeatable noise image, every channel and alpha varied.
	const noise = device.createTexture( {
		size: [ texels, texels ],
		format,
		usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
	} );
	let seed = 7;
	const next = () => (seed = seed * 16807 % 2147483647) / 2147483647;
	const pixels = Uint8Array.from( { length: texels * texels * 4 }, () => Math.floor( next() * 256 ) );
	device.queue.writeTexture( { texture: noise }, pixels, { bytesPerRow: texels * 4 }, [ texels, texels ] );
	const pipelines = createPipelines( device, format ), asked = [];
	const own = [ "rows", "weather" ];
	const owner = folding =>
		createGeometryResources(
			device,
			() => device,
			error => errors.push( String( error ) ),
			( state, surface, variant ) => {
				if ( folding ) asked.push( variant ?? "whole" );
				return pipelines.geometry( state, surface, folding || own.includes( variant ) ? variant : undefined );
			},
			{ texture: () => noise, acquire() {}, drop() {} },
			pipelines.worldSampler,
			pipelines.lightmapSampler,
			environment
		);
	const owners = [ owner( true ), owner( false ) ];
	await Promise.all( [ pipelines.ready, ...owners.map( geometry => geometry.ready ) ] );
	const eye = [ 0, 300, -500 ];
	const transform = viewProjection( { eye, target: [ 0, 0, 0 ], fov: 1, near: 1, far: 5000 }, 1 );
	const identity = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ];
	// A bumpy 12 x 12 sheet: normals, colours, masks and depth all vary.
	const cells = 12, positions = [], normals = [], uvs = [], colors = [], maskUVs = [], indices = [];
	for ( let z = 0; z <= cells; z++ ) {
		for ( let x = 0; x <= cells; x++ ) {
			positions.push( (x - cells / 2) * 70, next() * 60, (z - cells / 2) * 70 );
			normals.push( next() - 0.5, 1, next() - 0.5 );
			uvs.push( x * 0.7, z * 0.7 );
			colors.push( next(), next(), next(), next() );
			maskUVs.push( x & 1, z & 1 );
		}
	}
	for ( let z = 0; z < cells; z++ ) {
		for ( let x = 0; x < cells; x++ ) {
			const a = z * (cells + 1) + x, b = a + cells + 1;
			indices.push( a, b, b + 1, a, b + 1, a + 1 );
		}
	}
	const upload = ( geometry, material ) =>
		geometry.commands.upload( {
			world: true,
			material,
			transform: Float32Array.from( identity ),
			instances: Float32Array.from( identity ),
			positions: Float32Array.from( positions ),
			normals: Float32Array.from( normals ),
			uvs: Float32Array.from( uvs ),
			colors: Float32Array.from( colors ),
			maskUVs: Float32Array.from( maskUVs ),
			indices: Uint32Array.from( indices )
		}, {} );
	const white = [ 1, 1, 1, 1 ], tint = [ 0.9, 0.7, 0.8, 1 ];
	const ground = { color: white, alphaCutoff: 0, doubleSided: true, unlit: true };
	const base = { ...ground, blend: false, terrain: true };
	const object = { color: tint, ambient: [ 0.6, 0.8, 0.7 ], blend: false, objectFade: true, doubleSided: true };
	const scenes = {
		ground: [ base ],
		overlay: [ base, { ...ground, blend: true, terrain: true } ],
		lightmap: [ base, { ...ground, blend: true, lightmap: true } ],
		solid: [ { ...object, alphaCutoff: 0, unlit: false } ],
		cutout: [ { ...object, alphaCutoff: 0.5, unlit: false } ],
		lit: [ { ...object, alphaCutoff: 0.5, unlit: false, objectLight: 0.6 } ],
		unlit: [ { ...object, alphaCutoff: 0.25, unlit: true, stageFactor: 2 } ],
		fogless: [ { ...object, alphaCutoff: 0, unlit: false, fogDisabled: true, fadeAlphaOnly: true } ]
	};
	const native = new Float32Array( ENVIRONMENT_UNIFORM_BYTES / 4 );
	native.set( [ 0.8, 0.75, 0.7, 1 ], 8 );
	native.set( [ 0.25, 0.3, 0.35, 1 ], 12 );
	native.set( [ 0, -0.5, 0.86, 0 ], 16 );
	native.set( [ 0.5, 0.6, 0.7, 350 ], 28 );
	native.set( [ 900, 1, 0, eye[1] ], 32 );
	native.set( [ 0.2, 0.15, 0.1, 0 ], 40 );
	native.set( [ 0.9, 0.8, 0.6, 1 ], 52 );
	native.set( [ 0.4, 0.5, 0.6, 0 ], 72 );
	// Offsets of the optional inputs: the detailed terrain band, height fog,
	// the sun's arc, the rim light, and per-pixel light.
	const environments = {
		native: {},
		band: { 76: 0, 77: 0, 78: 0.5, 79: 1 },
		heightFog: { 88: 1 },
		sunArc: { 84: 0.3, 85: 0.9, 86: 0.3, 89: 1 },
		rim: { 91: 1 },
		pixelLight: { 94: 1 },
		noFog: { 33: 0 }
	};
	const comparisons = {};
	/*
	================
	draw

	One scene through one owner, read back.
	================
	*/
	async function draw( draws ) {
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginRenderPass( {
			colorAttachments: [ {
				view: color.createView(),
				clearValue: [ 0.2, 0.4, 0.6, 1 ],
				loadOp: "clear",
				storeOp: "store"
			} ],
			depthStencilAttachment: {
				view: depth.createView(),
				depthClearValue: 1,
				depthLoadOp: "clear",
				depthStoreOp: "discard"
			}
		} );
		for ( const item of draws ) {
			pass.setPipeline( item.pipeline );
			pass.setBindGroup( 0, item.binding );
			pass.setVertexBuffer( 0, item.vertices );
			pass.setIndexBuffer( item.indices, "uint32" );
			pass.drawIndexed( item.indexCount, item.instanceCount, item.firstIndex ?? 0, item.baseVertex ?? 0 );
		}
		pass.end();
		encoder.copyTextureToBuffer( { texture: color }, { buffer: readback, bytesPerRow }, [ size, size ] );
		device.queue.submit( [ encoder.finish() ] );
		await readback.mapAsync( GPUMapMode.READ );
		const image = new Uint8Array( readback.getMappedRange() ).slice();
		readback.unmap();
		return image;
	}
	/*
	================
	compare

	The channel values that differ, the first of them, and the red shades of
	the whole shader's image.
	================
	*/
	function compare( folded, whole ) {
		const shades = new Set();
		let differing = 0, first = null;
		for ( let i = 0; i < whole.length; i++ ) {
			if ( i % 4 === 0 ) shades.add( whole[i] );
			if ( folded[i] === whole[i] ) continue;
			differing++;
			first ??= { index: i, folded: folded[i], whole: whole[i] };
		}
		return { differing, first, shades: shades.size };
	}
	const folds = {};
	try {
		for ( const geometry of owners ) geometry.worldView( transform );
		for ( const [name, materials] of Object.entries( scenes ) ) {
			asked.length = 0;
			const [folded, whole] = owners.map( geometry => materials.map( material => upload( geometry, material ) ) );
			folds[name] = [ ...asked ];
			for ( const [stage, words] of Object.entries( environments ) ) {
				const env = native.slice();
				for ( const [at, value] of Object.entries( words ) ) env[Number( at )] = value;
				device.queue.writeBuffer( environment, 0, env );
				comparisons[`${name}/${stage}`] = compare( await draw( folded ), await draw( whole ) );
			}
		}
		return { comparisons, folds, errors };
	} finally {
		for ( const geometry of owners ) geometry.dispose();
		for ( const resource of [ environment, color, depth, readback, noise ] ) resource.destroy();
		device.destroy();
	}
}

test( "folded terrain and scenery match the whole shader pixel for pixel", { timeout: 120000 }, async () => {
	const { browser, page } = await launchProbeBrowser();
	try {
		await page.route( CLIENT_NEXT_BASE_URL + "/", route =>
			route.fulfill( {
				contentType: "text/html",
				body: "<!doctype html><body></body>"
			} ) );
		await page.goto( CLIENT_NEXT_BASE_URL );
		const { comparisons, folds, errors } = await page.evaluate( captureFolds );
		assert.deepEqual( errors, [] );
		assert.deepEqual( folds, {
			ground: [ "ground" ],
			overlay: [ "ground", "ground" ],
			lightmap: [ "ground", "ground-light" ],
			solid: [ "scenery" ],
			cutout: [ "scenery" ],
			lit: [ "scenery" ],
			unlit: [ "scenery" ],
			fogless: [ "scenery" ]
		} );
		assert.equal( Object.keys( comparisons ).length, 56, "8 scenes in 7 environments" );
		for ( const [name, { differing, first, shades }] of Object.entries( comparisons ) ) {
			assert.ok( shades > (name.endsWith( "/band" ) ? 0 : 20), `${name} draws a varied image` );
			assert.equal(
				differing,
				0,
				`${name}: ${differing} channel values differ, first ${JSON.stringify( first )}`
			);
		}
	} finally {
		await browser.close();
	}
} );
