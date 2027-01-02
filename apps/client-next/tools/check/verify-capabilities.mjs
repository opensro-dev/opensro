/*
===========================================================================

verify-capabilities.mjs - who may touch the GPU, the network, time and async

Walks the client sources and rejects any use of a guarded capability (GPU
device, command encoders, timers, network, workers, dynamic execution,
asynchronous code) outside the module that owns it. The owners are declared
here, in `rules` and ASYNC_OWNERS; adding one is a reviewed change.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { project, root, visit, ts, main } from "../project.mjs";
const runtime = "src/engine/runtime/";

// Port-only Local harbour assets, the opt-in table microphone and the
// two modal overlays. The platform owners release their listeners, audio
// nodes and animation frames on close.
const harbourArt = "src/engine/foundation/assets/harbour-art.ts";
const tableVoice = runtime + "platform/table-voice.ts";
const dartWindow = runtime + "platform/black-gull-darts.ts";
const dartFace = runtime + "platform/dart-face.ts";
const kaliScene = runtime + "kali-scene.ts";
const dartSession = runtime + "dart-session.ts";

// Modules whose job is asynchronous I/O. Everything else runs synchronously
// inside the frame or its owner's step.
const ASYNC_OWNERS = [
	tableVoice,
	dartWindow,
	kaliScene,
	// Web Crypto signs one report proof when an attached player files.
	runtime + "simulation/worker/session/report-proof.ts",
	runtime + "simulation/worker/session/http/http.ts",
	// The WebTransport attempt (#1448): connect, stream pump and cert fetch.
	runtime + "simulation/worker/network/network.ts",
	// Its cert-hash fetch and establish deadline (#1448).
	runtime + "simulation/worker/network/wt-path.ts",
	runtime + "assets/worker/loader.ts",
	// The asset worker's reads and the decodes of a world, a model and an image.
	runtime + "assets/worker/download.ts",
	runtime + "assets/worker/world-load.ts",
	runtime + "assets/worker/model-load.ts",
	runtime + "assets/worker/image-load.ts",
	"src/engine/foundation/assets/read-bytes.ts",
	// The asset worker's shared index files: a caller waits for a running read.
	"src/engine/foundation/assets/json-documents.ts",
	// The digest that names and checks content-addressed bytes (packs, references).
	"src/engine/foundation/assets/sha256.ts",
	runtime + "assets/worker/packs/packs.ts",
	// The pack reader's owners: manifests, the HD set, whole packs, large
	// pack headers and members, and the verified read.
	runtime + "assets/worker/packs/reader/state.ts",
	runtime + "assets/worker/packs/reader/manifests.ts",
	runtime + "assets/worker/packs/reader/hd-set.ts",
	runtime + "assets/worker/packs/reader/hd-install.ts",
	runtime + "assets/worker/packs/reader/whole-packs.ts",
	runtime + "assets/worker/packs/reader/pack-headers.ts",
	runtime + "assets/worker/packs/reader/members.ts",
	runtime + "assets/worker/packs/reader/member-bytes.ts",
	runtime + "assets/worker/packs/reader/reads.ts",
	runtime + "assets/worker/packs/blocks.ts",
	runtime + "assets/worker/packs/persistent.ts",
	// The persistent store's owners: its admission queue, open, legacy
	// cache, budget, inventory rebuild, publication and reads.
	runtime + "assets/worker/packs/store/admission.ts",
	runtime + "assets/worker/packs/store/open.ts",
	runtime + "assets/worker/packs/store/legacy.ts",
	runtime + "assets/worker/packs/store/budget.ts",
	runtime + "assets/worker/packs/store/rebuild.ts",
	runtime + "assets/worker/packs/store/publication.ts",
	runtime + "assets/worker/packs/store/read.ts",
	// The cross-window block lock and its hold (#4324).
	runtime + "assets/worker/packs/shared-blocks.ts",
	runtime + "assets/worker/world/resources/resources.ts",
	runtime + "assets/worker/navigation/navigation.ts",
	// Background install of the combat presentation set; worker-only I/O.
	runtime + "assets/worker/install.ts",
	// navigator.storage.persist(): a Window-only call the asset worker cannot make.
	"src/engine/foundation/assets/persistent-storage.ts",
	// The bug reporter: its settings and upload, the capture stream's
	// playback and the report window's send (issue #90).
	runtime + "bug-report/bug-report.ts",
	// The session filing lane's answer wait (#4109).
	runtime + "bug-report/filing.ts",
	runtime + "bug-report/recorder.ts",
	runtime + "bug-report/dialog.ts",
	runtime + "bug-report/trimmer.ts",
	runtime + "bug-report/transcode.ts",
	runtime + "bug-report/archive.ts",
	runtime + "bug-report/journal.ts",
	// The developer replay recorder's save: the references file from the
	// cache, then the gzip of the file (#6049).
	runtime + "replay/replay.ts",
	runtime + "replay/replay-file.ts",
	// The 3D viewer's still: one GPU copy mapped back, then encoded to a
	// PNG and posted to the embedding page (docs/guides/VIEWER.md).
	runtime + "renderer/device/portrait-readback.ts",
	runtime + "viewer/viewer.ts"
];
const device = runtime + "renderer/device/device.ts",
	frame = runtime + "renderer/frame/frame.ts",
	surface = runtime + "renderer/surface/surface.ts";
const pipelines = runtime + "renderer/device/pipelines.ts",
	images = runtime + "renderer/device/images.ts",
	geometry = runtime + "renderer/device/geometry.ts";
const ui = runtime + "renderer/device/ui.ts",
	uiAnchors = runtime + "renderer/device/ui-anchors.ts",
	uiBridge = runtime + "platform/ui/ui.ts";
const flares = runtime + "renderer/device/flares.ts";
const bugReport = runtime + "bug-report/bug-report.ts",
	buildInfo = runtime + "build-info/build-info.ts",
	bugRecorder = runtime + "bug-report/recorder.ts",
	bugDialog = runtime + "bug-report/dialog.ts",
	bugTrimmer = runtime + "bug-report/trimmer.ts",
	bugTranscode = runtime + "bug-report/transcode.ts",
	bugJournal = runtime + "bug-report/journal.ts";
// The developer replay recorder (#6049) and the Record control it shares
// with the bug reporter.
const replayRecorder = runtime + "replay/replay.ts",
	replayInput = runtime + "replay/input-capture.ts",
	replayFile = runtime + "replay/replay-file.ts",
	recordControl = "src/engine/foundation/ui/record-control.ts";
const thunder = runtime + "renderer/device/thunder.ts";
const timing = runtime + "renderer/device/timing.ts";
const waterReflection = runtime + "renderer/device/water-reflection.ts";
const bloom = runtime + "renderer/device/bloom.ts";
const finish = runtime + "renderer/device/finish.ts";
const shadows = runtime + "renderer/device/character-shadows.ts";
const sunShadow = runtime + "renderer/device/sun-shadow.ts";
const hdr = runtime + "renderer/device/hdr.ts";
const brightness = runtime + "renderer/device/brightness.ts";
const ambientOcclusion = runtime + "renderer/device/ambient-occlusion.ts";
// Port-only: a firework show (SRO_FIREWORKS): its picture's owner on the
// device, and its sounds, made in a worker of their own and mixed beside
// the game's in audio.ts's context.
const fireworks = runtime + "renderer/device/fireworks.ts",
	fireworkSounds = runtime + "audio/fireworks/fireworks.ts";
// Port-only: the experimental 4x multisampled scene buffers (device/msaa.ts).
const msaa = runtime + "renderer/device/msaa.ts";
const animation = runtime + "renderer/device/animation.ts";
const particleQuery = runtime + "renderer/device/particle-query.ts";
// The allocation meter (device/gpu-allocation-meter.ts): wraps the device's
// creation methods to count what every owner allocates (#4545).
const allocationMeter = runtime + "renderer/device/gpu-allocation-meter.ts";
// The write describer (device/gpu-write-errors.ts): wraps the queue's
// writeBuffer so a refused write names its buffer and bytes.
const writeErrors = runtime + "renderer/device/gpu-write-errors.ts";
// Port-only: the 3D viewer's still readback (docs/guides/VIEWER.md).
const portraitReadback = runtime + "renderer/device/portrait-readback.ts";
// The device's bundle-encoder wrapper: finishes the raw encoder it wraps (#2560).
const bundleEncoder = runtime + "renderer/device/bundle-encoder.ts";
const particles = runtime + "renderer/device/particles.ts";
// The particle pass's owners particles.ts composes: output arenas, input
// pages, device-bounded batches, the CPU fallback, the GPU graph executor
// and its graph frames, and the resident input stores they keep.
const particleParts = [
	"arenas",
	"pages",
	"batches",
	"cpu-fallback",
	"graphs",
	"graph-frames",
	"graph-gpu",
	"graph-plans",
	"graph-pages",
	"graph-steps",
	"graph-ribbons",
	"resident"
].map(
	part => runtime + "renderer/device/particle-" + part + ".ts"
);
const indexCull = runtime + "renderer/device/index-cull.ts";
// The resident GPU weather drops (#4692).
const weatherParticles = runtime + "renderer/device/weather-particles.ts";
const objectCull = runtime + "renderer/device/object-cull.ts";
// Geometry's parts (the split of geometry.ts by responsibility): each owns
// what geometry owned for its share, on geometry's device and encoder.
const geometryParts = [
	"bindings",
	"instance-tables",
	"lifetime",
	"material",
	"meshes",
	"palettes",
	"shadows",
	"stores",
	"streams"
].map( part => runtime + `renderer/device/geometry-${part}.ts` );
// The GPU-resident character passes geometry prepares on the frame encoder:
// sockets (with their bone and world readback), cloth and placements.
const socketPass = runtime + "renderer/device/socket-pass.ts";
const clothPass = runtime + "renderer/device/cloth-pass.ts";
const placementPass = runtime + "renderer/device/placement-pass.ts";
// The skeletal samples: one evaluation a pose, into the shared bone arena,
// on the animation owner's encoder (animation.ts).
const skeletalSamples = runtime + "renderer/device/skeletal-samples.ts";
const boneArena = runtime + "renderer/device/bone-arena.ts";
const actorTable = runtime + "renderer/device/actor-table.ts";
const instanceCull = runtime + "renderer/device/instance-cull.ts";
const characterPasses = [ socketPass, clothPass, placementPass, skeletalSamples, boneArena, actorTable, instanceCull ];
// The particle pass's resident material frame tables (#4692).
const particleMaterials = runtime + "renderer/device/particle-materials.ts";
const geometryUploads = runtime + "renderer/device/geometry-uploads.ts";
// Slabs of geometry's small buffers (uniforms, instances, vertex and index ranges).
const bufferSlabs = runtime + "renderer/device/buffer-slabs.ts";
const deviceInternals = [
	allocationMeter,
	writeErrors,
	...geometryParts,
	...characterPasses,
	// The GPU-resident culls and weather drops (#4692) take the device as
	// particles.ts does: created and retired by geometry preparation.
	indexCull,
	weatherParticles,
	objectCull,
	waterReflection,
	bloom,
	finish,
	device,
	pipelines,
	images,
	geometry,
	geometryUploads,
	bufferSlabs,
	ui,
	uiAnchors,
	flares,
	thunder,
	timing,
	animation,
	particleQuery,
	portraitReadback,
	particles,
	...particleParts,
	particleMaterials,
	shadows,
	sunShadow,
	hdr,
	brightness,
	ambientOcclusion,
	msaa,
	fireworks
];
export const rules = {
	createQuerySet: [ timing ],
	resolveQuerySet: [ frame ],
	mapAsync: [ timing ],
	getMappedRange: [ timing ],
	Audio: [ runtime + "audio/music/music.ts" ],
	createElement: [
		kaliScene,
		dartWindow,
		dartFace,
		tableVoice,
		runtime + "platform/telemetry.ts",
		runtime + "platform/features-menu.ts",
		runtime + "platform/attendance-notice.ts",
		uiBridge,
		runtime + "platform/ui/cursor.ts",
		runtime + "platform/ui/drag-shield.ts",
		bugRecorder,
		bugDialog,
		bugTrimmer,
		recordControl,
		replayRecorder
	],
	// The picking mask readback, shared by the renderer and the asset worker.
	// The viewer encodes its still to a PNG (docs/guides/VIEWER.md).
	OffscreenCanvas: [ "src/engine/foundation/rendering/pick-alpha.ts", bugRecorder, runtime + "viewer/viewer.ts" ],
	AudioContext: [ tableVoice, runtime + "audio/audio.ts", fireworkSounds ],
	decodeAudioData: [ runtime + "audio/audio.ts" ],
	createPanner: [ runtime + "audio/audio.ts" ],
	createBufferSource: [ tableVoice, runtime + "audio/audio.ts", fireworkSounds ],
	createGain: [ runtime + "audio/audio.ts", fireworkSounds ],
	// The viewer page drives its own frames (viewer-runtime.ts, docs/guides/VIEWER.md).
	requestAnimationFrame: [ kaliScene, dartWindow, runtime + "runtime-frame.ts", runtime + "viewer-runtime.ts" ],
	cancelAnimationFrame: [ kaliScene, dartWindow, runtime + "runtime-frame.ts", runtime + "runtime-lifetime.ts" ],
	// The asset worker's reads own their retry and stall timers, its progress
	// beat its coalescing timer (download.ts, load-progress.ts); persistent storage owns bounded
	// optional-cache deadlines, cleared on settlement or owner timeout. The
	// background installer owns its whole-game pause recheck (#3926): one timer
	// at a time, its loop ended by the row turning off or by disposal.
	// The network owner arms the WebTransport connect and WELCOME deadlines
	// (#1448), cleared on establishment, welcome, disconnect or disposal.
	// The pack block cache releases its blocks after an idle spell, one
	// timer re-armed per read and cleared on disposal.
	setTimeout: [
		harbourArt,
		runtime + "simulation/worker/clock/clock.ts",
		// A stopping simulation worker's grace (host.ts dispose), cleared when it answers.
		runtime + "simulation/host.ts",
		runtime + "assets/worker/download.ts",
		runtime + "assets/worker/load-progress.ts",
		runtime + "assets/worker/install.ts",
		runtime + "assets/worker/packs/store/admission.ts",
		runtime + "assets/worker/packs/blocks.ts",
		runtime + "simulation/worker/network/network.ts",
		runtime + "simulation/worker/network/wt-path.ts",
		// The presence report's minute, re-armed per report and cleared on disposal.
		runtime + "presence/presence.ts",
		uiBridge
	],
	clearTimeout: [
		runtime + "simulation/worker/clock/clock.ts",
		runtime + "simulation/host.ts",
		runtime + "assets/worker/download.ts",
		runtime + "assets/worker/load-progress.ts",
		runtime + "assets/worker/packs/store/admission.ts",
		runtime + "assets/worker/packs/blocks.ts",
		runtime + "simulation/worker/network/network.ts",
		runtime + "simulation/worker/network/wt-path.ts",
		runtime + "presence/presence.ts",
		uiBridge
	],
	setInterval: [ tableVoice ],
	createRenderBundleEncoder: [ device ],
	createBundleEncoder: [ device, frame ],
	executeBundles: [ frame ],
	requestAdapter: [ device ],
	requestDevice: [ device ],
	createCommandEncoder: [ device ],
	createEncoder: [ frame, device ],
	beginRenderPass: [ frame, device ],
	beginComputePass: [ frame ],
	finish: [ frame, device ],
	submit: [ frame, device ],
	createImageBitmap: [
		harbourArt,
		kaliScene,
		dartSession,
		runtime + "assets/worker/model-load.ts",
		runtime + "assets/worker/image-load.ts"
	],
	createSampler: [ device ],
	getContext: [
		dartWindow,
		dartFace,
		surface,
		"src/engine/foundation/rendering/pick-alpha.ts",
		bugRecorder,
		bugTrimmer,
		runtime + "viewer/viewer.ts"
	],
	createBuffer: [ tableVoice, device ],
	createTexture: [ device ],
	createBindGroup: [ device ],
	createBindGroupLayout: [ device ],
	createPipelineLayout: [ device ],
	createShaderModule: [ device ],
	createRenderPipeline: [ device ],
	createRenderPipelineAsync: [ device ],
	createComputePipeline: [ device ],
	createComputePipelineAsync: [ device ],
	writeBuffer: [ device ],
	writeTexture: [ device ],
	copyExternalImageToTexture: [ device ],
	pushErrorScope: [ device ],
	popErrorScope: [ device ],
	getCurrentTexture: [ surface ],
	// The recorder and transcoder configure WebCodecs, not a canvas.
	configure: [ surface, device, bugRecorder, bugTranscode ],
	unconfigure: [ surface ],
	addEventListener: [
		dartWindow,
		tableVoice,
		runtime + "assets/worker/download.ts", // AbortSignal releases a pending download backoff.
		// Cancellation releases a cache waiter, retaining native admission.
		runtime + "assets/worker/packs/store/admission.ts",
		runtime + "assets/worker/packs/store/open.ts",
		// Cancellation releases a read waiting on a shared pack or manifest
		// download (untilCancelled); the listener is removed on every exit.
		runtime + "assets/worker/packs/reader/state.ts",
		// AbortSignal cancels a stalled body read; the listener is removed on every exit.
		"src/engine/foundation/assets/read-bytes.ts",
		runtime + "platform/telemetry.ts",
		runtime + "platform/platform.ts",
		// The Features dropdown's own clicks and keys; platform.ts's lifetime signal removes them.
		runtime + "platform/features-menu.ts",
		// The skill bar key guard; the same lifetime signal removes it.
		runtime + "platform/quickbar-platform.ts",
		// The attendance notice's two buttons; the same lifetime signal removes them.
		runtime + "platform/attendance-notice.ts",
		// The presence report's trusted input, blur and visibility; its dispose removes them.
		runtime + "presence/presence.ts",
		device,
		uiBridge,
		runtime + "platform/ui/cursor.ts",
		// The drag shield's gesturestart refusal, live only while a drag runs (GH #1242).
		runtime + "platform/ui/drag-shield.ts",
		// A touch tap's held hover ends on the next touch, wheel or scroll (GH #1243).
		runtime + "platform/ui/touch-inspect.ts",
		bugReport,
		bugDialog,
		bugTrimmer,
		bugTranscode,
		bugJournal,
		// The Record control's click; the replay recorder's input, only
		// while it records (an AbortController removes both).
		recordControl,
		replayInput,
		// The 3D viewer's resize, and its turn, pan, zoom and refused context
		// menu on the picture canvas (docs/guides/VIEWER.md); the page's life.
		runtime + "viewer/viewer.ts",
		runtime + "viewer/viewer-input.ts"
	],
	fetch: [
		harbourArt,
		kaliScene,
		dartWindow,
		runtime + "simulation/worker/session/http/http.ts",
		runtime + "assets/worker/download.ts",
		// The transport's cert-hash document before a WebTransport attempt (#1448).
		runtime + "simulation/worker/network/wt-path.ts",
		bugReport,
		// The replay recorder's references file, from the browser cache (#6049).
		replayFile,
		// The Agent's one GET /title/build for the FPS chip.
		buildInfo,
		// The Agent's public schedule feed for the port-only Event Calendar (#3532).
		runtime + "ui/hud/event-calendar-hud.ts",
		// The Agent's public schedule feed for the port-only title maintenance notice (#3925).
		runtime + "ui/hud/maintenance-notice-hud.ts",
		// The Agent's published catalogue notes for the port-only Changelog (#4962).
		runtime + "ui/hud/changelog-hud.ts"
	],
	WebSocket: [ runtime + "simulation/worker/network/network.ts", runtime + "simulation/worker/network/links.ts" ],
	WebTransport: [
		runtime + "simulation/worker/network/network.ts",
		runtime + "simulation/worker/network/links.ts",
		runtime + "simulation/worker/network/wt-path.ts"
	],
	Worker: [ runtime + "simulation/host.ts", runtime + "assets/assets.ts", fireworkSounds ]
};
// A geometry pipeline for a native state no scene precompiles is compiled
// at its first upload, as D3D9 applies any render state at once.
for ( const name of [ "createShaderModule", "createRenderPipeline", "createRenderPipelineAsync", "createSampler" ] ) {
	rules[name].push( pipelines );
}
for (
	const name of [
		"createTexture",
		"createBindGroup",
		"writeTexture",
		"copyExternalImageToTexture",
		"pushErrorScope",
		"popErrorScope"
	]
) rules[name].push( images );
for (
	const name of [
		"createBuffer",
		"createTexture",
		"createBindGroup",
		"writeBuffer",
		"writeTexture",
		"pushErrorScope",
		"popErrorScope"
	]
) rules[name].push( geometry );
for (
	const name of [
		"createBuffer",
		"createTexture",
		"createBindGroup",
		"writeBuffer",
		"writeTexture",
		"pushErrorScope",
		"popErrorScope",
		"createSampler"
	]
) rules[name] ??= [], rules[name].push( ...geometryParts );
// The character passes: their shaders, layouts, pipelines, buffers and
// bind groups, encoded by geometry preparation; sockets map their readback.
for (
	const name of [
		"createShaderModule",
		"createBindGroupLayout",
		"createPipelineLayout",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass"
	]
) rules[name] ??= [], rules[name].push( ...characterPasses );
for ( const name of [ "mapAsync", "getMappedRange" ] ) rules[name].push( socketPass );
// The sun cascade's comparison sampler (bindings 13/14) is geometry-owned:
// every world draw binds it, so it lives with the draws' other samplers.
rules.createSampler.push( geometry );
// The allocation meter creates nothing itself: it wraps the device's
// creation methods so every owner's allocation joins the GPU totals.
for ( const name of [ "createBuffer", "createTexture", "createBindGroup" ] ) rules[name].push( allocationMeter );
// The write describer writes nothing itself: it wraps the queue's writes.
rules.writeBuffer.push( writeErrors );
for ( const name of [ "createBuffer", "writeBuffer", "createCommandEncoder", "finish", "submit" ] ) {
	rules[name].push( geometryUploads );
}
// A staged set (createStagedSlabs) uploads its mirrors' dirty spans itself.
for ( const name of [ "createBuffer", "writeBuffer" ] ) rules[name].push( bufferSlabs );
for (
	const name of [
		"createShaderModule",
		"createRenderPipelineAsync",
		"createBindGroupLayout",
		"createPipelineLayout",
		"createBuffer",
		"createTexture",
		"createSampler",
		"createBindGroup",
		"writeBuffer",
		"writeTexture",
		"copyExternalImageToTexture"
	]
) rules[name].push( ui, uiAnchors );
for (
	const name of [
		"createShaderModule",
		"createComputePipelineAsync",
		"createRenderPipelineAsync",
		"createBuffer",
		"createSampler",
		"createBindGroup",
		"createBindGroupLayout",
		"createPipelineLayout",
		"writeBuffer"
	]
) rules[name].push( flares );
for (
	const name of [
		"createShaderModule",
		"createRenderPipelineAsync",
		"createRenderPipeline",
		"createBuffer",
		"createBindGroup",
		"writeBuffer"
	]
) rules[name].push( thunder );
for (
	const name of [
		"createShaderModule",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass"
	]
) rules[name].push( animation );
// The particle presentation pass, like skinning, is encoded by geometry
// preparation on the frame encoder into the draws' own buffers.
for (
	const name of [
		"createShaderModule",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass"
	]
) rules[name].push( particles, ...particleParts );
// The terrain index cull (index-cull.ts), like skinning, is encoded by
// geometry preparation on the frame encoder into the draws' own buffers.
for (
	const name of [
		"createShaderModule",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass"
	]
) rules[name].push( indexCull );
// The weather drops (weather-particles.ts): their pool, arguments and
// step uniforms, stepped by geometry preparation on the frame encoder.
for (
	const name of [
		"createShaderModule",
		"createBindGroupLayout",
		"createPipelineLayout",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass",
		"clearBuffer"
	]
) rules[name] ??= [], rules[name].push( weatherParticles );
// The world object cull (object-cull.ts): its arguments, records and view,
// tested by geometry preparation on the frame encoder.
for (
	const name of [
		"createShaderModule",
		"createComputePipelineAsync",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginComputePass"
	]
) rules[name] ??= [], rules[name].push( objectCull );
// Its material tables: a store's buffer, written when a table first appears.
for ( const name of [ "createBuffer", "writeBuffer" ] ) rules[name].push( particleMaterials );
// Geometry preparation encodes device-owned skinning and shadow prepasses on
// the frame encoder; it cannot create, submit, or finish an encoder.
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createSampler",
		"createBuffer",
		"createTexture",
		"createBindGroup",
		"writeBuffer",
		"beginRenderPass"
	]
) rules[name].push( shadows );
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createSampler",
		"createTexture",
		"createBindGroup",
		"createBindGroupLayout",
		"createPipelineLayout",
		"beginRenderPass"
	]
) rules[name].push( bloom );
// The presentation pass owns its encoder and submission, like the particle
// query: it runs after the frame submit, from ColorTarget.present.
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createSampler",
		"createBindGroup",
		"createBindGroupLayout",
		"createPipelineLayout",
		"createCommandEncoder",
		"beginRenderPass",
		"submit",
		"finish"
	]
) rules[name].push( finish );
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createSampler",
		"createTexture",
		"createBindGroup",
		"beginRenderPass"
	]
) rules[name].push( hdr );
// A firework show's passes, on the frame's encoder, and its own buffers.
for (
	const name of [
		"createShaderModule",
		"createRenderPipelineAsync",
		"createBindGroupLayout",
		"createPipelineLayout",
		"createBuffer",
		"createTexture",
		"createSampler",
		"createBindGroup",
		"writeBuffer",
		"beginRenderPass"
	]
) rules[name].push( fireworks );
// Its sounds arrive as samples: an AudioBuffer, not a GPU buffer.
rules.createBuffer.push( fireworkSounds );
// The video page's brightness owner (#3908): the scene intermediate and
// the gamma pass the frame presents through.
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createSampler",
		"createTexture",
		"createBindGroup",
		"createBuffer",
		"writeBuffer",
		"beginRenderPass"
	]
) rules[name].push( brightness );
// The experimental occlusion owner (#2094): it totals the frame's
// stored depth into the half-resolution factor the surfaces sample.
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createTexture",
		"createBindGroup",
		"createBuffer",
		"writeBuffer",
		"beginRenderPass"
	]
) rules[name].push( ambientOcclusion );
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createTexture",
		"createBindGroup",
		"beginRenderPass"
	]
) rules[name].push( msaa );
for (
	const name of [
		"createShaderModule",
		"createRenderPipeline",
		"createTexture",
		"writeTexture",
		"createSampler",
		"createBuffer",
		"createBindGroup",
		"writeBuffer",
		"beginRenderPass"
	]
) rules[name].push( sunShadow );
for ( const name of [ "createBuffer", "createTexture", "writeBuffer", "beginRenderPass" ] ) {
	rules[name].push( waterReflection );
}
rules.createBuffer.push( timing );
for (
	const name of [
		"createShaderModule",
		"createRenderPipelineAsync",
		"createBuffer",
		"createQuerySet",
		"createBindGroup",
		"writeBuffer",
		"createCommandEncoder",
		"beginRenderPass",
		"resolveQuerySet",
		"submit",
		"finish",
		"mapAsync",
		"getMappedRange"
	]
) rules[name].push( particleQuery );
for ( const name of [ "createBuffer", "createCommandEncoder", "submit", "finish", "mapAsync", "getMappedRange" ] ) {
	rules[name].push( portraitReadback );
}
for ( const name of [ "finish" ] ) {
	rules[name].push( bundleEncoder );
}
/*
================
verifyCapabilities
================
*/
export function verifyCapabilities( base = root ) {
	const model = project( base ), issues = [];
	const contractPath = path.join( base, "execution-contract.json" ),
		barriers = fs.existsSync( contractPath ) ?
			JSON.parse( fs.readFileSync( contractPath, "utf8" ) ).frameBarriers ?? [] :
			[];
	/*
	================
	nativeBarrier
	================
	*/
	function nativeBarrier( file, n ) {
		let fn = n;
		while ( fn && !ts.isFunctionLike( fn ) ) fn = fn.parent;
		return barriers.some( b => b.file === file && b.function === fn?.name?.getText() );
	}
	for ( const [file, source] of model.files ) {
		visit( source, n => {
			const neutral = file.startsWith( "src/engine/contracts/" ) || file.startsWith( "src/engine/foundation/" );
			if ( neutral && ts.isIdentifier( n ) && /^GPU[A-Z]/.test( n.text ) ) {
				issues.push( `${file}: backend GPU type in renderer-neutral contract` );
			}
			if (
				ts.isElementAccessExpression( n ) && ts.isIdentifier( n.expression ) &&
				[ "globalThis", "window", "self", "navigator" ].includes( n.expression.text ) &&
				!ts.isStringLiteralLike( n.argumentExpression )
			) {
				issues.push( `${file}: computed global capability access forbidden` );
			}
			if (
				ts.isPropertyAccessExpression( n ) && ts.isIdentifier( n.expression ) &&
				n.expression.text === "navigator" && n.name.text === "gpu" && file !== device
			) {
				issues.push( `${file}: navigator.gpu belongs to the device owner` );
			}
			// Reject captured aliases and destructuring as well as direct calls.
			if (
				(ts.isIdentifier( n ) || ts.isStringLiteralLike( n )) && Object.hasOwn( rules, n.text ) &&
				!rules[n.text].includes( file )
			) {
				const parent = n.parent;
				const capabilityReference =
					ts.isIdentifier( n ) && !ts.isPropertySignature( parent ) && !ts.isMethodSignature( parent ) ||
					ts.isStringLiteralLike( n ) && ts.isElementAccessExpression( parent ) &&
						parent.argumentExpression === n;
				if ( capabilityReference && !file.endsWith( "/internal/gpu-contract.ts" ) ) {
					issues.push( `${file}: reference to ${n.text} escapes its owner` );
				}
			}
			if (
				ts.isIdentifier( n ) && [ "GPUDevice", "GPUQueue", "GPUAdapter" ].includes( n.text ) &&
				!(n.text === "GPUDevice" ? deviceInternals.includes( file ) : file === device)
			) {
				issues.push( `${file}: raw ${n.text} outside device owner` );
			}
			if (
				ts.isIdentifier( n ) && [ "GPUCanvasContext" ].includes( n.text ) &&
				![ device, surface, runtime + "renderer/internal/gpu-contract.ts" ].includes( file )
			) {
				issues.push( `${file}: raw canvas context outside surface capability` );
			}
			if (
				ts.isIdentifier( n ) && [ "GPUCommandEncoder", "GPURenderBundleEncoder" ].includes( n.text ) &&
				!([
					animation,
					particles,
					...particleParts,
					indexCull,
					weatherParticles,
					objectCull,
					geometry,
					...geometryParts,
					...characterPasses,
					shadows,
					sunShadow,
					waterReflection,
					fireworks,
					msaa,
					finish,
					device,
					runtime + "renderer/surface/surface.ts"
				].includes( file ) &&
					n.text === "GPUCommandEncoder") &&
				![ frame, runtime + "renderer/internal/gpu-contract.ts" ].includes( file )
			) {
				issues.push( `${file}: raw command encoder outside frame capability` );
			}
			if (
				!nativeBarrier( file, n ) &&
				!ASYNC_OWNERS.includes( file ) &&
				(ts.isAwaitExpression( n ) ||
					ts.isFunctionLike( n ) && n.modifiers?.some( m => m.kind === ts.SyntaxKind.AsyncKeyword ))
			) {
				issues.push( `${file}: asynchronous execution requires an explicit owner contract` );
			}
			if ( ts.isIdentifier( n ) && [ "eval", "Function" ].includes( n.text ) ) {
				issues.push( `${file}: dynamic execution forbidden` );
			}
			if ( ts.isCallExpression( n ) || ts.isNewExpression( n ) ) {
				const e = n.expression;
				const name = ts.isIdentifier( e ) ?
					e.text :
					ts.isPropertyAccessExpression( e ) ?
					e.name.text :
					ts.isElementAccessExpression( e ) && ts.isStringLiteralLike( e.argumentExpression ) ?
					e.argumentExpression.text :
					null;
				if ( name && Object.hasOwn( rules, name ) && !rules[name].includes( file ) ) {
					issues.push( `${file}: ${name} belongs to a different owner` );
				}
			}
		} );
	}
	return issues;
}
if ( process.argv[1] === import.meta.filename ) {
	main( () => verifyCapabilities() );
}
