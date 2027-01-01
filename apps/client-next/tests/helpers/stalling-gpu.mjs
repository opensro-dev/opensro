/*
===========================================================================

stalling-gpu.mjs - a WebGPU double whose device starts can go unanswered

A device start is three promises the browser owes the page: the adapter,
the device, and the pipeline builds (src/engine/foundation/rendering/
device-start.ts). stallingGpu() serves a complete enough device for the
renderer to reach a frame, and lets a test leave any one of those
promises unsettled for chosen starts: the #5174 stall, which neither
rejects nor loses the device. It counts the requests it was asked, so a
test reads a replacement as one more request, and it can lose the newest
device the way a GPU process reset does.

===========================================================================
*/

// Limits generous enough for every renderer owner to build.
const GPU_LIMITS = {
	maxStorageBufferBindingSize: 128 * 1024 * 1024,
	maxBufferSize: 256 * 1024 * 1024,
	maxComputeWorkgroupsPerDimension: 65535
};
// The WebGPU flag namespaces the renderer reads as globals.
export const GPU_GLOBALS = {
	GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 },
	GPUBufferUsage: { UNIFORM: 64, COPY_DST: 8, STORAGE: 128 },
	GPUTextureUsage: { TEXTURE_BINDING: 4, COPY_DST: 2, RENDER_ATTACHMENT: 16 }
};
const PIPELINE = { getBindGroupLayout: () => ({}) };
const VIEWED = { createView: () => ({}), destroy() {} };
const RENDER_PASS = {
	end() {},
	setBlendConstant() {},
	executeBundles() {},
	setPipeline() {},
	setBindGroup() {},
	draw() {}
};
const BUNDLE_ENCODER = { setPipeline() {}, setBindGroup() {}, draw() {}, finish: () => ({}) };
const COMMAND_ENCODER = { beginRenderPass: () => RENDER_PASS, finish: () => ({}) };
const QUEUE = {
	writeBuffer() {},
	writeTexture() {},
	submit() {},
	copyExternalImageToTexture() {},
	onSubmittedWorkDone: async () => undefined
};

/*
================
unanswered

A promise the browser never settles.
================
*/
function unanswered() {
	return new Promise( () => {} );
}

/*
================
fakeDevice

One device; with stalled pipelines its asynchronous render pipeline
builds never settle. lost is the promise the browser settles when the
device is lost.
================
*/
function fakeDevice( pipelinesStall, lost ) {
	return {
		limits: GPU_LIMITS,
		features: new Set(),
		lost,
		addEventListener() {},
		destroy() {},
		pushErrorScope() {},
		popErrorScope: async () => null,
		createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
		createBindGroupLayout: () => ({}),
		createPipelineLayout: () => ({}),
		createComputePipelineAsync: async () => ({}),
		createRenderPipeline: () => PIPELINE,
		createRenderPipelineAsync: pipelinesStall ? unanswered : async () => PIPELINE,
		createSampler: () => ({}),
		createBuffer: () => ({ destroy() {} }),
		createTexture: () => VIEWED,
		createBindGroup: () => ({}),
		createRenderBundleEncoder: () => BUNDLE_ENCODER,
		createCommandEncoder: () => COMMAND_ENCODER,
		queue: QUEUE
	};
}

/*
================
stallingGpu

navigator.gpu for a test. stallAt( start ) names the leg ("adapter",
"device" or "pipelines") that goes unanswered for that start, counted
from 0, "both" for the adapter and then the device, or null for a start
that completes. requests counts the adapter and device requests so far;
loseNewest() loses the device served last; answerAdapter( start ) answers
that start's adapter request after all.
================
*/
export function stallingGpu( stallAt ) {
	const requests = { adapters: 0, devices: 0 };
	const late = new Map();
	let loseNewest = () => {};
	const requestDevice = stage => {
		requests.devices += 1;
		if ( stage === "device" || stage === "both" ) return unanswered();
		const lost = new Promise( resolve => loseNewest = () => resolve( { reason: "unknown", message: "" } ) );
		return Promise.resolve( fakeDevice( stage === "pipelines", lost ) );
	};
	const requestAdapter = () => {
		const start = requests.adapters, stage = stallAt( start );
		requests.adapters += 1;
		const adapter = { features: new Set(), limits: GPU_LIMITS, requestDevice: () => requestDevice( stage ) };
		if ( stage !== "adapter" && stage !== "both" ) return Promise.resolve( adapter );
		return new Promise( resolve => late.set( start, () => resolve( adapter ) ) );
	};
	return {
		requests,
		requestAdapter,
		getPreferredCanvasFormat: () => "bgra8unorm",
		loseNewest: () => loseNewest(),
		answerAdapter: start => late.get( start )()
	};
}

/*
================
stallingCanvas

A canvas whose WebGPU context accepts every call.
================
*/
export function stallingCanvas() {
	const context = { configure() {}, unconfigure() {}, getCurrentTexture: () => VIEWED };
	return { getContext: () => context };
}
