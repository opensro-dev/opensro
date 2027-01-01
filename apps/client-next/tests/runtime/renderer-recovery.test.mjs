/*
===========================================================================

renderer-recovery.test.mjs - a device refused for memory is replaced

The renderer side of device recovery (#2866, split from
lifecycle.test.mjs for the source-size gate): the first device is lost,
and while its replacement builds, Chrome refuses a pipeline allocation
with an OperationError DOMException ("Not enough memory left."). The
renderer must stay in its paced recovery and accept the next device
instead of reporting the session failed. Device-level shapes of the
same refusal live in device-loss.test.mjs.

===========================================================================
*/
import "../helpers/native-source-loader.mjs";
import { pathToFileURL as sourceFileUrl } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { root } from "../../tools/project.mjs";

/*
================
mockGlobal
================
*/
function mockGlobal( t, name, value ) {
	const original = Object.getOwnPropertyDescriptor( globalThis, name );
	Object.defineProperty( globalThis, name, { configurable: true, value } );
	t.after( () => {
		if ( original ) Object.defineProperty( globalThis, name, original );
		else delete globalThis[name];
	} );
}

/*
================
load
================
*/
async function load( file ) {
	return import( sourceFileUrl( path.join( root, file ) ).href );
}

const GPU_LIMITS = {
	maxStorageBufferBindingSize: 128 * 1024 * 1024,
	maxBufferSize: 256 * 1024 * 1024,
	maxComputeWorkgroupsPerDimension: 65535
};
const { createRenderer } = await load( "src/engine/runtime/renderer/renderer.ts" );

test("a replacement device refused for memory is retried, not the end of the session", async t => {
	// #2866: the first device is lost, and while its replacement builds,
	// Chrome refuses a pipeline allocation with this DOMException. The
	// renderer must stay in its paced recovery and accept the next
	// device instead of reporting the session failed.
	mockGlobal( t, "GPUShaderStage", { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 } );
	mockGlobal( t, "GPUBufferUsage", { UNIFORM: 64, COPY_DST: 8, STORAGE: 128 } );
	mockGlobal( t, "GPUTextureUsage", { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 } );
	const devices = [];
	let refuseSurface = false, chipOff = false;
	const context = {
		configure() {},
		unconfigure() {},
		getCurrentTexture() {
			if ( refuseSurface ) throw new Error( "Out of memory" );
			return {
				createView() {
					return {};
				}
			};
		}
	};
	mockGlobal( t, "navigator", {
		gpu: {
			requestAdapter: async request =>
				chipOff && !request?.forceFallbackAdapter ? null : ({
					features: new Set(),
					info: { vendor: "qualcomm", architecture: "adreno-7xx" },
					requestDevice: async () => {
						let lose;
						const index = devices.length;
						const device = {
							limits: GPU_LIMITS,
							lost: new Promise( resolve => lose = resolve ),
							addEventListener() {},
							destroyed: false,
							destroy() {
								this.destroyed = true;
							},
							pushErrorScope() {},
							popErrorScope: async () => null,
							createShaderModule() {
								return { getCompilationInfo: async () => ({ messages: [] }) };
							},
							createBindGroupLayout() {
								return {};
							},
							createPipelineLayout() {
								return {};
							},
							createComputePipelineAsync: async () => ({}),
							createRenderPipeline() {
								return {
									getBindGroupLayout() {
										return {};
									}
								};
							},
							async createRenderPipelineAsync() {
								if ( index === 1 ) {
									throw new DOMException( "Not enough memory left.", "OperationError" );
								}
								return {
									getBindGroupLayout() {
										return {};
									}
								};
							},
							createSampler() {
								return {};
							},
							createBuffer() {
								return { destroy() {} };
							},
							createTexture() {
								return {
									createView() {
										return {};
									},
									destroy() {}
								};
							},
							createBindGroup() {
								return {};
							},
							createRenderBundleEncoder() {
								return {
									setPipeline() {},
									setBindGroup() {},
									draw() {},
									finish() {
										return {};
									}
								};
							},
							createCommandEncoder() {
								return {
									beginRenderPass() {
										return {
											end() {},
											setBlendConstant() {},
											executeBundles() {},
											setPipeline() {},
											setBindGroup() {},
											draw() {}
										};
									},
									finish() {
										return {};
									}
								};
							},
							queue: {
								writeBuffer() {},
								writeTexture() {},
								submit() {},
								copyExternalImageToTexture() {},
								onSubmittedWorkDone: async () => undefined
							}
						};
						devices.push( { device, lose } );
						return device;
					}
				}),
			getPreferredCanvasFormat: () => "bgra8unorm"
		}
	} );
	let nowMs = 0;
	mockGlobal( t, "performance", { now: () => nowMs } );
	const settle = () => new Promise( resolve => setImmediate( resolve ) );
	const renderer = createRenderer( { getContext: () => context } );
	await settle();
	renderer.frame( { width: 100, height: 100 } );
	assert.equal( renderer.phase(), "running", renderer.error() ?? undefined );
	assert.deepEqual( renderer.takeDegradations(), [], "a healthy start reports nothing" );
	nowMs += 5000;
	// Lose the device; the replacement's build is refused for memory.
	devices[0].lose( { reason: "unknown", message: "fixture loss" } );
	await settle();
	renderer.frame( { width: 100, height: 100 } );
	nowMs += 30000;
	renderer.frame( { width: 100, height: 100 } );
	await settle();
	await settle();
	assert.equal( devices.length, 2, "the replacement device was attempted" );
	// The picture was black while the game ran on: the loss is reported once.
	const [lost, ...more] = renderer.takeDegradations();
	const bindGroups = report => Number( /bindGroups=(\d+)/.exec( report.message )?.[1] );
	assert.equal( lost.code, "gpu-device-replaced" );
	// The clock jumped past the first replacement's bound before its adapter came.
	assert.deepEqual( more, [ { code: "gpu-answer-late", message: "stage=adapter ageMs=30000 found=true" } ] );
	assert.match(
		lost.message,
		/^adapter=qualcomm\/adreno-7xx software=false drew=true ageMs=5000 stage=pipelines direct=false bindGroups=\d+ error=Device lost \(unknown\): fixture loss$/
	);
	assert.deepEqual( renderer.takeDegradations(), [], "handed out once" );
	assert.equal( renderer.phase(), "starting", "the refusal is retried, not terminal" );
	// The next device builds clean and the session runs on: one frame
	// stamps the refusal, the clock crosses the wait, the next replaces.
	renderer.frame( { width: 100, height: 100 } );
	nowMs += 30000;
	renderer.frame( { width: 100, height: 100 } );
	await settle();
	renderer.frame( { width: 100, height: 100 } );
	assert.equal( devices.length, 3 );
	const [refused] = renderer.takeDegradations();
	assert.match( refused.message, /drew=false .*Not enough memory left/ );
	assert.equal( renderer.phase(), "running", renderer.error() ?? undefined );
	// The next device runs, but its first frame never gets a surface to draw on.
	devices[2].lose( { reason: "unknown", message: "fixture loss" } );
	await settle();
	refuseSurface = true;
	const framesUntil = async count => {
		for ( let i = 0; i < 6 && devices.length < count; i++ ) {
			renderer.frame( { width: 100, height: 100 } );
			await settle();
			nowMs += 30000;
		}
		assert.equal( devices.length, count );
	};
	await framesUntil( 4 );
	const [second] = renderer.takeDegradations();
	assert.match( second.message, /drew=true .*fixture loss/ );
	assert.ok( bindGroups( second ) > 0, "the next device counts too" );
	assert.ok( bindGroups( second ) <= bindGroups( lost ), "from zero: a lost device's groups are not carried over" );
	await framesUntil( 5 );
	assert.match( renderer.takeDegradations()[0].message, /drew=false .*Out of memory/ );
	refuseSurface = false;
	// The browser turns the chip off: eight seconds of asking, then its software adapter.
	await settle();
	renderer.frame( { width: 100, height: 100 } );
	assert.equal( renderer.phase(), "running", renderer.error() ?? undefined );
	nowMs += 1000;
	renderer.frame( { width: 100, height: 100 } );
	nowMs += 60000;
	renderer.frame( { width: 100, height: 100 } );
	chipOff = true;
	devices[4].lose( { reason: "unknown", message: "fixture loss" } );
	await settle();
	const lostAtMs = nowMs;
	while ( devices.length < 6 && nowMs < lostAtMs + 60000 ) {
		renderer.frame( { width: 100, height: 100 } );
		await settle();
		nowMs += 100;
	}
	assert.equal( devices.length, 6 );
	assert.ok( nowMs - lostAtMs < 10000, `the picture came back after ${nowMs - lostAtMs} ms` );
	renderer.dispose();
});
