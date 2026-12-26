/*
===========================================================================

ui-binding-retention.test.mjs - a changed UI texture rebinds only itself

Each bag slot has its own icon texture, so selling an item changes one. The
UI resources used to forget every bind group then, and a mass sale rebuilt
the whole screen's bindings for each item sold.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { createUiResources } = await import( "../../src/engine/runtime/renderer/device/ui.ts" );

const TEXTURE_BINDING = 2, MASK_BINDING = 4;

/*
================
fakeDevice

Textures and their views carry an identity; bind groups keep what they name.
================
*/
function fakeDevice() {
	const groups = [];
	/** @type {any} */
	const device = {
		features: new Set(),
		createBindGroupLayout: () => ({}),
		createPipelineLayout: () => ({}),
		createShaderModule: () => ({}),
		createRenderPipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
		createBuffer: options => ({ ...options, destroy() {} }),
		createSampler: () => ({}),
		createTexture() {
			const texture = { destroy() {}, createView: () => ({ texture }) };
			return texture;
		},
		createBindGroup( options ) {
			const named = binding => options.entries.find( entry => entry.binding === binding ).resource.texture;
			const group = { texture: named( TEXTURE_BINDING ), mask: named( MASK_BINDING ) };
			groups.push( group );
			return group;
		},
		queue: { writeTexture() {}, copyExternalImageToTexture() {}, writeBuffer() {} }
	};
	return { groups, device };
}

/** @returns {any} */
const image = ( width = 2 ) => ({
	data: new Uint8ClampedArray( width * 2 * 4 ),
	width,
	height: 2,
	colorSpace: "srgb"
});
/** @param {string} texture @param {number} x @param {string} [mask] @returns {any} */
const quad = ( texture, x, mask ) => ({
	texture,
	rect: [ x, 0, 10, 10 ],
	uv: [ 0, 0, 1, 1 ],
	color: [ 1, 1, 1, 1 ],
	clip: [ 0, 0, 100, 100 ],
	...(mask && { mask: { texture: mask, rect: [ 0, 0, 1, 1 ] } })
});
/** @returns {any} */
const scene = quads => ({ width: 100, height: 100, quads });

test("a replaced or released texture rebuilds only the bind groups that name it", async t => {
	/** @type {any} */
	const gpu = globalThis;
	const saved = [ gpu.GPUBufferUsage, gpu.GPUShaderStage, gpu.GPUTextureUsage ];
	gpu.GPUBufferUsage = { STORAGE: 1, COPY_DST: 2, UNIFORM: 4 };
	gpu.GPUShaderStage = { VERTEX: 1, FRAGMENT: 2 };
	gpu.GPUTextureUsage = { TEXTURE_BINDING: 1, COPY_DST: 2, RENDER_ATTACHMENT: 4 };
	t.after( () => {
		[gpu.GPUBufferUsage, gpu.GPUShaderStage, gpu.GPUTextureUsage] = saved;
	} );
	const { groups, device } = fakeDevice(), retired = new Set();
	const owner = createUiResources( device, "rgba8unorm", () => "rgba8unorm", resource => retired.add( resource ) );
	await owner.ready;
	const quads = [ quad( "frame", 0 ), quad( "icon", 10 ), quad( "button", 20, "mask" ) ];
	for ( const id of [ "frame", "icon", "button", "mask" ] ) owner.texture( id, image() );
	owner.prepare( scene( quads ) );
	assert.equal( groups.length, 3 );

	// The icon alone changes extent: one new texture, one new bind group.
	owner.texture( "icon", image( 4 ) );
	let draws = owner.prepare( scene( [ ...quads ] ) );
	assert.equal( groups.length, 4, "only the icon binds again" );
	const live = () => {
		for ( const draw of draws ) {
			const { texture, mask } = /** @type {any} */ (draw.binding);
			assert.ok( !retired.has( texture ) && !retired.has( mask ), "a draw names a retired texture" );
		}
	};
	live();

	// A mask is named by the group of the image it cuts.
	owner.texture( "mask", image( 4 ) );
	draws = owner.prepare( scene( [ ...quads ] ) );
	assert.equal( groups.length, 5, "only the masked button binds again" );
	live();

	// A sold item's icon goes away and its quad draws absent.
	owner.texture( "icon", null );
	draws = owner.prepare( scene( [ ...quads ] ) );
	assert.equal( groups.length, 5 );
	assert.equal( draws.reduce( ( sum, draw ) => sum + draw.count, 0 ), 2 );
	live();
	owner.dispose();
});
