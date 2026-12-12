/*
===========================================================================

geometry.ts - GPU geometry resources

The device's geometry owner: GeometryCommands for the renderer modules,
and the frame lifecycle the device drives (beginFrame, flushMaterials,
prepare, endFrame, dispose). It composes the owners that do the work,
each with one job:

	geometry-types.ts		 the draw record and stream layout
	geometry-stores.ts		 slabs, owned buffers and the stream writer
	geometry-meshes.ts		 shared skinned meshes and skin tables
	geometry-palettes.ts	 shared palettes and the skeletal pass's entry
	geometry-material.ts	 pipeline state, material uniform and writers
	geometry-shadows.ts		 the shadow passes that borrow draws
	geometry-bindings.ts	 bind groups, the scene surface, pass siblings
	geometry-instance-tables.ts	 instance tables, row states, transforms
	geometry-streams.ts		 vertex, index and cloth stream writes
	geometry-lifetime.ts	 upload and release

Every command is a wrapper here, so the renderer's calls resolve to this
owner; the compute passes (culls, weather, skeletal, sockets, particles)
encode from prepare in a fixed order.

===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import type { GpuWork } from "@/engine/foundation/rendering/gpu-work";
import { INSTANCE_ROW_BYTES } from "@/engine/foundation/rendering/geometry-instances";
import type {
	CharacterShadowRequest,
	GeometryCommands,
	GeometryDraw,
	GpuBonesRequest,
	GpuTimingFrame,
	GraphRibbonRequest,
	ImageDraw,
	InstanceRows,
	ParticlePresentation,
	SocketChannel,
	WeatherStep
} from "@/engine/runtime/renderer/internal/gpu-contract";
import type { createGpuAnimationResources } from "./animation";
import { DeviceDraw } from "./device-draw";
import type { ImageLeases } from "./images";
import { createIndexCull } from "./index-cull";
import { createObjectCull } from "./object-cull";
import type { createParticlePresentation } from "./particles";
import { destroyNow, type Retire } from "./retirement";
import { createSocketPass, createSocketPipeline, type SocketPass } from "./socket-pass";
import { createClothPass } from "./cloth-pass";
import { createActorTable } from "./actor-table";
import type { ActorSceneUpdate } from "@/engine/foundation/rendering/actor-scene-layout";
import { createInstanceCull } from "./instance-cull";
import { createPlacementPass } from "./placement-pass";
import type { ClothGpuPlan } from "@/engine/foundation/animation/cloth-gpu-plan";
import type { ClothCommand } from "@/engine/foundation/animation/cloth-schedule";
import { createWeatherParticles } from "./weather-particles";
import { createGeometryBindings, type Pipelines } from "./geometry-bindings";
import { createGeometryInstanceTables, type InstanceUpdate } from "./geometry-instance-tables";
import { createGeometryLifetime } from "./geometry-lifetime";
import { createMaterialWriter } from "./geometry-material";
import { createSharedMeshes } from "./geometry-meshes";
import { createSharedPalettes } from "./geometry-palettes";
import { createGeometryShadows, type SceneState } from "./geometry-shadows";
import { createGeometryStores } from "./geometry-stores";
import { createGeometryStreams, type PositionUpdate } from "./geometry-streams";
import { MATRIX_BYTES, type DrawRegistry, VERTEX_BYTES, VERTEX_FLOATS } from "./geometry-types";

export { geometryPipelineState } from "./geometry-material";

type Animation = ReturnType<typeof createGpuAnimationResources>;
type Sampling = ( filtered: boolean, detail: number, anisotropic: boolean ) => GPUSampler;
// An empty matrix stream: the scratch updates' value between calls.
const NO_FLOATS = new Float32Array( 0 );
// A ribbon point's vertices: the strip's two sides.
const RIBBON_POINT_VERTICES = 2;

/*
================
createGeometryResources

pipelines gives the geometry pipeline for a state on a scene surface
(the HDR stage's rgba16float intermediate, the MSAA stage's 4x sibling,
or the preview pass's coverage sibling) and variant (the shader a draw
with row states or a weather draw needs). Each draw holds a lease on its
images for as long as it binds them. A frame may still name a released
buffer: retire lets the device decide when it dies. lightmapSampling is
the clamped sampler of the anisotropy stage; without it the lightmap
sampler stays the one given. work counts the upload arena's submits and
writes (#4392). indirectDraws is false where draws may not submit GPU
indirect arguments at all: Intel gen-12lp hangs on indirect draws
(gpu-facts.ts), so there the culls choose on the CPU and every draw
submits its own counts.
================
*/
export function createGeometryResources(
	created: GPUDevice,
	current: () => GPUDevice,
	fail: ( error: unknown ) => void,
	pipelines: Pipelines,
	images: ImageLeases,
	worldSampler: GPUSampler,
	lightmapSampler: GPUSampler,
	environment: GPUBuffer,
	sampling?: Sampling,
	animation?: Animation,
	format: GPUTextureFormat = "rgba8unorm",
	particles?: ReturnType<typeof createParticlePresentation>,
	retire: Retire = destroyNow,
	lightmapSampling?: ( anisotropic: boolean ) => GPUSampler,
	work?: GpuWork,
	indirectDraws = true,
	releaseStacks = false
) {
	const registry: DrawRegistry = { metadata: new Map(), buffers: new Map() };
	// The scene surface and the sun cascade switch (geometry-bindings.ts).
	const scene: SceneState = { floatScene: false, msaaScene: false, shadowEnabled: false };
	// GPU-culled terrain layer draws, the resident rain and snow drops, and
	// GPU-culled world object draws.
	const indexCull = createIndexCull( created, retire, indirectDraws );
	const weatherParticles = createWeatherParticles( created, retire, indirectDraws );
	const objectCull = createObjectCull( created, retire, indirectDraws );
	const stores = createGeometryStores( { created, current, retire, work } );
	const meshes = createSharedMeshes( retire );
	const palettes = createSharedPalettes( { current, retire, animation, stores } );
	// Particle rows read this frame's GPU transforms: a socket job's world
	// for an attached emitter's follow, a skin palette for its emitter bone.
	particles?.connect( {
		world: ( channel, job, target ) =>
			channel.copyWorld?.( target.encoder, job, target.buffer, target.offset ) ?? false,
		palette: ( source, matrix, target ) => palettes.copyMatrix( source, matrix, target )
	} );
	const materials = createMaterialWriter( registry, current, stores.dynamicMaterialSlabs );
	const shadows = createGeometryShadows( {
		current,
		registry,
		images,
		worldUniform: stores.worldUniform,
		environment,
		format,
		scene,
		retire
	} );
	const bindings = createGeometryBindings( {
		created,
		current,
		registry,
		pipelines,
		images,
		environment,
		worldSampler,
		lightmapSampler,
		sampling,
		lightmapSampling,
		format,
		scene,
		shadows,
		defaultSkin: stores.defaultSkin,
		retire
	} );
	// GPU-culled character draws: every row kept, the survivors compacted
	// and counted on the GPU (instance-cull.ts).
	const instanceCull = createInstanceCull( { device: created, retire, registry, bindings, indirectDraws } );
	// The culls a draw's count changes and release reach: the object cull's
	// and the instance cull's, one port.
	const drawCulls: typeof objectCull = {
		...objectCull,
		refresh( draw: DeviceDraw ) {
			objectCull.refresh( draw );
			instanceCull.refresh( draw );
		},
		forget( draw: DeviceDraw ) {
			objectCull.forget( draw );
			instanceCull.forget( draw );
		}
	};
	const tables = createGeometryInstanceTables( {
		current,
		fail,
		registry,
		stores,
		bindings,
		shadows,
		objectCull: drawCulls,
		retire
	} );
	const streams = createGeometryStreams( { current, registry, meshes, stores, objectCull: drawCulls } );
	const lifetime = createGeometryLifetime( {
		current,
		fail,
		registry,
		pipelines,
		images,
		stores,
		meshes,
		palettes,
		bindings,
		tables,
		shadows,
		scene,
		indexCull,
		objectCull: drawCulls,
		weatherParticles,
		particles,
		retire,
		releaseStacks
	} );
	// GPU sockets: one pipeline, one channel a character renderer.
	const socketPipeline = animation ? createSocketPipeline( created ) : undefined;
	const socketChannels = new Set<SocketPass>();
	// GPU cloth: every skinned cloth draw's solver (cloth-pass.ts).
	const cloth = createClothPass( created, registry, retire );
	// Character instance matrices from a batch table (placement-pass.ts).
	const placement = createPlacementPass( created, registry, retire );
	// The persistent actor records' GPU mirror (actor-table.ts): one for the
	// device, its skeleton words resolved through the skeletal pass.
	const actorTable = animation ?
		createActorTable( {
			device: created,
			retire,
			view: owner => animation.skeleton( owner ),
			moved: () => animation.skeletonMoves()
		} ) :
		null;
	// The scratch calls of the two positional commands with most streams,
	// refilled on every call: a ribbon or a batch updates every frame.
	const positionUpdate: PositionUpdate = { positions: NO_FLOATS };
	const instanceUpdate: InstanceUpdate = { instances: NO_FLOATS };

	/*
	================
	socketRow

	The instance buffer and byte offset of draw's row, which a socket job
	writes; null for a released draw or a row past its capacity.
	================
	*/
	function socketRow( draw: unknown, row: number ) {
		const handle = draw as GeometryDraw, meta = registry.metadata.get( handle );
		if ( !meta || row < 0 || row >= handle.instanceCapacity ) return null;
		return { buffer: meta.instances.buffer, offset: (meta.instances.offset ?? 0) + row * INSTANCE_ROW_BYTES };
	}

	/*
	================
	socketChannel

	A new character renderer's socket channel; its dispose forgets it.
	================
	*/
	function socketChannel( skeletal: Animation ): SocketChannel {
		const pass = createSocketPass( created, skeletal, socketPipeline!, retire );
		socketChannels.add( pass );
		return {
			available: pass.available,
			queue: jobs => pass.queue( jobs, socketRow ),
			copyWorld: pass.copyWorld,
			readback: pass.readback,
			dispose() {
				socketChannels.delete( pass );
				pass.dispose();
			}
		};
	}

	/*
	================
	liveDeviceDraw

	draw as this owner's handle, refused once released or foreign.
	================
	*/
	function liveDeviceDraw( draw: GeometryDraw ): DeviceDraw {
		if ( !(draw instanceof DeviceDraw) ) throw new Error( "Unknown geometry draw" );
		if ( !registry.metadata.has( draw ) ) throw new Error( "Unknown geometry draw" );
		return draw;
	}

	/*
	================
	gpuAnimationCommands

	The skeletal pass's commands, present only with GPU animation.
	================
	*/
	function gpuAnimationCommands( skeletal: Animation ) {
		return {
			gpuAnimationStats: () => ({
				...skeletal.stats(),
				cpuUploadBytes: palettes.cpuUploadBytes(),
				culledDraws: instanceCull.stats().draws,
				cullDispatches: instanceCull.stats().dispatches,
				actorSlots: actorTable?.capacity() ?? 0,
				cloth: cloth.stats()
			}),
			socketChannel: () => socketChannel( skeletal ),
			prepareGpuBones: ( request: GpuBonesRequest ) => palettes.prepareGpuBones( request ),
			clockGpuBones: ( seconds: number ) => skeletal.clock( seconds ),
			parkGpuBones: ( source: Float32Array ) => skeletal.park( source ),
			publishActors: ( update: ActorSceneUpdate ) => actorTable?.update( update ),
			actorTable: () => actorTable?.buffer() ?? null
		};
	}

	const commands: GeometryCommands = Object.freeze( {
		hdrPreview( draws: readonly GeometryDraw[] ) {
			return bindings.hdrPreview( draws );
		},
		singleSampled( draws: readonly GeometryDraw[] ) {
			return bindings.singleSampled( draws );
		},
		waterReflection(
			input: { matrix?: Float32Array; height: number; above: boolean; seconds: number; },
			draws: readonly GeometryDraw[]
		) {
			return bindings.waterReflection( input, draws );
		},
		characterShadows( requests: readonly CharacterShadowRequest[], blob?: ImageDraw ) {
			return shadows.characterShadows( requests, blob );
		},
		...(animation ? gpuAnimationCommands( animation ) : {}),
		/*
		================
		presentParticles

		Hands an owned skinned draw's instances and palette to the particle
		presentation, which draws one instance a slot from its own output;
		the draw rebinds to what it now draws.
		================
		*/
		repeatParticles: () => particles?.repeat(),
		presentParticles( draw: GeometryDraw, presentation: ParticlePresentation ) {
			const meta = registry.metadata.get( draw );
			if ( !particles ) throw Error( "Particle presentation unavailable" );
			if ( !meta || !registry.buffers.has( draw ) || meta.bones === stores.defaultBones || meta.palette ) {
				throw Error( "Particle presentation requires an owned skinned draw" );
			}
			if ( meta.selection.instanceCount !== presentation.rows * presentation.slots ) {
				throw Error( "Particle presentation must draw one instance a slot" );
			}
			if ( !meta.stores.owned ) throw Error( "Particle presentation requires owned instances" );
			if ( !meta.bindParticles ) {
				meta.bindParticles = drawn => {
					meta.drawn = drawn;
					DeviceDraw.rebind( meta.selection, bindings.drawBinding( meta, draw.pipeline ) );
					shadows.forget( draw );
				};
			}
			particles.present( draw, meta.instances.buffer, meta.bones, presentation, meta.bindParticles );
		},
		updateBones( draw: GeometryDraw, bones: Float32Array, revision?: number ) {
			return palettes.updateBones( registry.metadata.get( draw ), bones, revision );
		},
		/*
		================
		cullDraw

		The GPU-culled draws (index-cull.ts): cullDraw adopts a live draw with
		room for capacity source indices, cullSource and cullRanges fill it,
		cullView sets the frame's frusta. A culled draw's indices are the
		pass's, never updateIndices'.
		================
		*/
		cullDraw( draw: GeometryDraw, capacity: number ) {
			indexCull.adopt( liveDeviceDraw( draw ), capacity );
		},
		cullSource( draw: GeometryDraw, at: number, indices: Uint32Array ) {
			indexCull.source( liveDeviceDraw( draw ), at, indices );
		},
		cullRanges( draw: GeometryDraw, table: Uint32Array, count: number ) {
			indexCull.ranges( liveDeviceDraw( draw ), table, count );
		},
		cullView( main: Float64Array, mirror: Float64Array | null ) {
			indexCull.view( main, mirror );
			objectCull.view( main, mirror );
			instanceCull.view( main, mirror );
		},
		/*
		================
		cullObject

		Makes an opaque world object draw GPU-culled against sphere (centre
		xyz, radius; object-cull.ts): it stays in the frame's list while
		resident.
		================
		*/
		cullObject( draw: GeometryDraw, sphere: readonly number[] ) {
			objectCull.adopt( liveDeviceDraw( draw ), sphere );
		},
		/*
		================
		cullInstances

		Makes an opaque character draw's rows GPU-culled and compacted
		(instance-cull.ts) against its model's radius; false when the draw
		keeps the CPU's instance count.
		================
		*/
		cullInstances: ( draw: GeometryDraw, radius: number ) => instanceCull.adopt( liveDeviceDraw( draw ), radius ),
		/*
		================
		mapActors

		A culled draw's rows' actor slots, so the cull pass places them from
		the actor table (instance-cull.ts actors).
		================
		*/
		mapActors: ( draw: GeometryDraw, slots: Int32Array, revision: number ) =>
			instanceCull.actors( liveDeviceDraw( draw ), slots, revision ),
		instanceCullAvailable: () => instanceCull.available(),
		drawRevision: () => DeviceDraw.revision,
		/*
		================
		weatherSpawn / weatherCorners / weatherStep

		The resident weather drops (weather-particles.ts): new drops' records
		into a region's slots, a region's billboard corners, and the frame's
		one step, which the next prepare encodes.
		================
		*/
		weatherSpawn( region: number, slot: number, records: Uint32Array ) {
			weatherParticles.spawn( region, slot, records );
		},
		weatherCorners( region: number, corners: Float32Array ) {
			weatherParticles.corners( region, corners );
		},
		weatherStep( step: WeatherStep ) {
			return weatherParticles.step( step );
		},
		updateIndices( draw: GeometryDraw, indices: Uint32Array ) {
			streams.updateIndices( draw, indices );
		},
		updatePositions(
			draw: GeometryDraw,
			positions: Float32Array,
			colors?: Float32Array,
			uvs?: Float32Array,
			ranges?: readonly (readonly [number, number])[],
			slot?: number
		) {
			positionUpdate.positions = positions;
			positionUpdate.colors = colors;
			positionUpdate.uvs = uvs;
			positionUpdate.ranges = ranges;
			positionUpdate.slot = slot;
			try {
				streams.updatePositions( draw, positionUpdate );
			} finally {
				positionUpdate.positions = NO_FLOATS;
				positionUpdate.colors = positionUpdate.uvs = positionUpdate.ranges = undefined;
			}
		},
		writeClothStream( draw: GeometryDraw, first: number, entries: Uint32Array ) {
			streams.writeClothStream( draw, first, entries );
		},
		writeVertices( draw: GeometryDraw, base: number, vertices: Float32Array ) {
			streams.writeVertices( draw, base, vertices );
		},
		dropMirror( draw: GeometryDraw ) {
			streams.dropMirror( draw );
		},
		streamVertices( draw: GeometryDraw, base: number, vertices: Float32Array ) {
			streams.streamVertices( draw, base, vertices );
		},
		updateInstances(
			draw: GeometryDraw,
			instances: Float32Array,
			opacity?: Float32Array,
			appearance?: Float32Array,
			pointLights?: Float32Array,
			paletteOffsets?: Uint32Array,
			rows?: InstanceRows
		): GeometryDraw {
			instanceUpdate.instances = instances;
			instanceUpdate.opacity = opacity;
			instanceUpdate.appearance = appearance;
			instanceUpdate.pointLights = pointLights;
			instanceUpdate.paletteOffsets = paletteOffsets;
			instanceUpdate.rows = rows;
			try {
				return tables.updateInstances( draw, instanceUpdate );
			} finally {
				instanceUpdate.instances = NO_FLOATS;
				instanceUpdate.opacity = instanceUpdate.appearance = instanceUpdate.pointLights = undefined;
				instanceUpdate.paletteOffsets = undefined;
				instanceUpdate.rows = undefined;
			}
		},
		updateTextureFactor( draw: GeometryDraw, rgba: Float32Array ) {
			materials.updateTextureFactor( draw, rgba );
		},
		updateMaterialColors( draw: GeometryDraw, rgb: Float32Array, flags: number ) {
			materials.updateMaterialColors( draw, rgb, flags );
		},
		updateRowStates( draw: GeometryDraw, states: Float32Array ) {
			tables.updateRowStates( draw, states );
		},
		updateEquipmentGlow(
			draw: GeometryDraw,
			color: Float32Array,
			uv: Float32Array,
			gain: number,
			alphaTest: boolean,
			enabled: boolean
		) {
			materials.updateEquipmentGlow( draw, color, uv, gain, alphaTest, enabled );
		},
		updateTextureTransform( draw: GeometryDraw, matrix: Float32Array ) {
			materials.updateTextureTransform( draw, matrix );
		},
		updateTransform( draw: GeometryDraw, transform: Float32Array ) {
			tables.updateTransform( draw, transform );
		},
		upload( data: Geometry, image?: ImageDraw, paletteOffsets?: Uint32Array, environmentImage?: ImageDraw ) {
			return lifetime.upload( { data, image, paletteOffsets, environmentImage } );
		},
		releasedDraw( draw: GeometryDraw ) {
			return lifetime.releasedDraw( draw );
		},
		release( draw: GeometryDraw ) {
			lifetime.release( draw );
			cloth.forget( draw );
			placement.forget( draw );
		},
		placeInstances( draw: GeometryDraw, matrices: Float32Array, first: number, end: number ) {
			return placement.place( draw, matrices, first, end );
		},
		clothAvailable() {
			return cloth.available();
		},
		particleTicks() {
			return !!particles?.available();
		},
		particleGraphs() {
			return particles?.graphs();
		},
		/*
		================
		graphRibbon

		A graph ribbon draw's strips this frame, written by the GPU into its
		vertices (particle-graphs.ts ribbon).
		================
		*/
		graphRibbon( draw: GeometryDraw, request: GraphRibbonRequest ) {
			const meta = registry.metadata.get( draw ), graphs = particles?.graphs();
			if ( !meta || !graphs ) return;
			if ( request.rows * request.points * RIBBON_POINT_VERTICES > meta.vertexFloats / VERTEX_FLOATS ) {
				throw Error( "Graph ribbon outside its draw" );
			}
			graphs.ribbon( request, draw.vertices, (draw.baseVertex ?? 0) * VERTEX_BYTES );
		},
		clothStep( draw: GeometryDraw, plan: ClothGpuPlan, command: ClothCommand ) {
			return cloth.queue( draw, plan, command );
		}
	} );

	return {
		/*
		================
		beginFrame
		================
		*/
		beginFrame() {
			stores.uploads.beginFrame();
			particles?.beginFrame();
		},
		/*
		================
		uploads

		The submission arena; the device submits each frame through it so CPU
		streams upload before the completed frame's compute and render work.
		================
		*/
		uploads: stores.uploads,
		/*
		================
		flushMaterials

		The dynamic materials' and the row states' updates in one write a
		slab. The device calls it before every frame submit, the deferred
		frame's included, so the writes precede the commands that read them;
		endFrame calls it too.
		================
		*/
		flushMaterials() {
			stores.flush();
		},
		/*
		================
		endFrame

		An abandoned frame still commits its material updates, as the direct
		writes did, while retirement still holds the ranges released this
		frame.
		================
		*/
		endFrame() {
			try {
				stores.flush();
			} finally {
				stores.uploads.endFrame();
			}
		},
		commands,
		ready: Promise.all( [
			animation?.ready,
			particles?.ready,
			indexCull.ready,
			weatherParticles.ready,
			objectCull.ready,
			instanceCull.ready
		] ),
		/*
		================
		prepare

		The frame's compute passes, in order: the culls and weather, the
		character placements (instance matrices the later passes read), the
		skeletal pass, each socket channel (which reads the skeletal pass's
		bones), the cloth solvers (which read this frame's palettes), the
		particles and the character shadows.
		================
		*/
		prepare( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			indexCull.encode( encoder, timing );
			weatherParticles.encode( encoder, timing );
			objectCull.encode( encoder, timing );
			placement.encode( encoder, timing );
			animation?.encode( encoder, timing );
			for ( const channel of socketChannels ) channel.encode( encoder, timing );
			cloth.encode( encoder, timing );
			particles?.encode( encoder, timing );
			instanceCull.encode( encoder, timing, actorTable?.buffer() ?? null );
			shadows.encode( encoder, timing );
		},
		textureOptions( nextFiltered: boolean, nextDetail: number, nextAnisotropic?: boolean ) {
			bindings.textureOptions( nextFiltered, nextDetail, nextAnisotropic );
		},
		/*
		================
		worldView
		================
		*/
		worldView( transform: Float32Array ) {
			const view = transform.buffer as ArrayBuffer;
			current().queue.writeBuffer( stores.worldUniform, 0, view, transform.byteOffset, MATRIX_BYTES );
		},
		/*
		================
		sunShadow

		The experimental cascade owner: the renderer prepares it per frame
		(eye, light) and encodes its caster pass before the main pass.
		================
		*/
		sunShadow() {
			return shadows.sun();
		},
		sceneBindings( sceneFloat: boolean, sceneMsaa = false ) {
			bindings.sceneBindings( sceneFloat, sceneMsaa );
		},
		refreshShadowBindings( enabled: boolean ) {
			bindings.refreshShadowBindings( enabled );
		},
		refreshAmbientOcclusion( view: GPUTextureView | null ) {
			bindings.refreshAmbientOcclusion( view );
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			bindings.dispose();
			shadows.dispose();
			for ( const channel of socketChannels ) channel.dispose();
			socketChannels.clear();
			cloth.dispose();
			placement.dispose();
			actorTable?.dispose();
			animation?.dispose();
			particles?.dispose();
			for ( const buffers of registry.buffers.values() ) {
				for ( const buffer of buffers ) buffer.destroy();
			}
			palettes.dispose();
			meshes.dispose();
			indexCull.dispose();
			weatherParticles.dispose();
			objectCull.dispose();
			instanceCull.dispose();
			stores.dispose();
			registry.buffers.clear();
			registry.metadata.clear();
		}
	};
}
