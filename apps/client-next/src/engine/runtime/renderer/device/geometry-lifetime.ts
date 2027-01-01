/*
===========================================================================

geometry-lifetime.ts - a draw's upload and release

Owns how a Geometry becomes a live draw and how it stops being one. An
upload lays the mesh's streams (a slab range, a shared skinned mesh, or
buffers of its own), its transform, instance table and row states, its
skin table and palette, its material uniform and its bind group, then
records the draw (geometry-types.ts DrawMeta). A failed upload unwinds
everything it made. A release retires all of that, drops the draw's
images and tells every pass that borrows it, and keeps the releasing
stack, so an owner still listing the draw can be named.

===========================================================================
*/
import type { Geometry } from "@/engine/contracts/geometry";
import { validClothStreamSlots } from "@/engine/foundation/animation/cloth-stream";
import { instanceCapacity, INSTANCE_ROW_BYTES } from "@/engine/foundation/rendering/geometry-instances";
import type { GeometryDraw, ImageDraw } from "../internal/gpu-contract";
import type { BufferSlice } from "./buffer-slabs";
import { DeviceDraw } from "./device-draw";
import type { ImageLeases } from "./images";
import type { createIndexCull } from "./index-cull";
import type { createObjectCull } from "./object-cull";
import type { createParticlePresentation } from "./particles";
import type { Retire } from "./retirement";
import type { createWeatherParticles } from "./weather-particles";
import { variantOf, type BindingSource, type GeometryBindings, type Pipelines } from "./geometry-bindings";
import type { GeometryInstanceTables } from "./geometry-instance-tables";
import {
	checkMaterialImages,
	clampedSampling,
	geometryPipelineState,
	packMaterial,
	paletteStride,
	textureFactorOffset
} from "./geometry-material";
import { keptVertices, packedVertices, packSkinTable, type SharedMeshes } from "./geometry-meshes";
import { validatePaletteOffsets, type SharedPalettes } from "./geometry-palettes";
import { foldOf } from "./geometry-folds";
import type { GeometryShadows, SceneState } from "./geometry-shadows";
import type { GeometryStores } from "./geometry-stores";
import {
	INDEX_BYTES,
	MATRIX_BYTES,
	MATRIX_FLOATS,
	POSITION_FLOATS,
	VERTEX_BYTES,
	VERTEX_FLOATS,
	type Binding,
	type DrawMeta,
	type DrawRegistry,
	type SharedMesh,
	type SharedPalette
} from "./geometry-types";

// The one instance an upload without instances draws: identity.
const IDENTITY = [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] as const;

/*
================
UploadRequest

One upload: its geometry, its image and second image (a reflection's
environment, a lightmap or a MultiTex stage), and the palette offsets of
a draw that shares its batch's palette.
================
*/
export type UploadRequest = {
	data: Geometry;
	image?: ImageDraw;
	paletteOffsets?: Uint32Array;
	environmentImage?: ImageDraw;
};
/*
================
Made

What an upload has made so far, which a failure unwinds.
================
*/
type Made = { buffers: GPUBuffer[]; slices: BufferSlice[]; palette?: SharedPalette; mesh?: SharedMesh; };
/*
================
Streams

An upload's vertex and index streams: a shared mesh's, slab ranges, or
buffers of its own.
================
*/
type Streams = {
	vertices: GPUBuffer;
	indices: GPUBuffer;
	vertexStore?: BufferSlice;
	indexStore?: BufferSlice;
	interleaved?: Float32Array;
};
/*
================
Skinning

An upload's skin table and palette.
================
*/
type Skinning = { skin: GPUBuffer; bones: GPUBuffer; jointMaximum: number; };
/*
================
LifetimePorts
================
*/
export type LifetimePorts = {
	current: () => GPUDevice;
	fail: ( error: unknown ) => void;
	registry: DrawRegistry;
	pipelines: Pipelines;
	images: ImageLeases;
	stores: GeometryStores;
	meshes: SharedMeshes;
	palettes: SharedPalettes;
	bindings: GeometryBindings;
	tables: GeometryInstanceTables;
	shadows: GeometryShadows;
	scene: SceneState;
	indexCull: ReturnType<typeof createIndexCull>;
	objectCull: ReturnType<typeof createObjectCull>;
	weatherParticles: ReturnType<typeof createWeatherParticles>;
	particles?: ReturnType<typeof createParticlePresentation>;
	retire: Retire;
	// Whether a release records its stack for the stale-draw report
	// (RuntimeDiagnostics.drawReleaseStacks). Off, a release records only
	// its time: an Error per released draw is a captured stack and a large
	// object, and a hunt releases draws every frame.
	releaseStacks?: boolean;
};

/*
================
skinned

Whether data is a skinned mesh: its joints, weights and bones are all set.
================
*/
function skinned( data: Geometry ): boolean {
	return !!(data.joints && data.weights && data.bones);
}

/*
================
jointMaximumOf
================
*/
function jointMaximumOf( data: Geometry ): number {
	let maximum = 0;
	const joints = data.joints;
	if ( joints ) { for ( let i = 0; i < joints.length; i++ ) maximum = Math.max( maximum, joints[i]! ); }
	return maximum;
}

/*
================
checkCloth

The stream lives after the skin entries of the draw's own skin table:
only a skinned mesh without dynamic vertices carries one, and its slots
must name its vertices.
================
*/
function checkCloth( data: Geometry, clothBase: number ) {
	if ( !data.clothStream ) return;
	if ( !skinned( data ) || data.dynamicVertices ) throw Error( "A cloth stream needs a skinned mesh" );
	if ( !validClothStreamSlots( data.clothStream, clothBase ) ) throw Error( "Invalid cloth stream slots" );
}

/*
================
createGeometryLifetime
================
*/
export function createGeometryLifetime( ports: LifetimePorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const current = ports.current;
	const fail = ports.fail;
	const registry = ports.registry;
	const images = ports.images;
	const stores = ports.stores;
	const meshes = ports.meshes;
	const palettes = ports.palettes;
	const bindings = ports.bindings;
	const tables = ports.tables;
	const shadows = ports.shadows;
	const releaseStacks = ports.releaseStacks === true;
	// Released draws and their release records (releasedDraw): the release
	// time, and the releasing stack only when releaseStacks is on.
	const releasedDraws = new WeakMap<GeometryDraw, number | { atMs: number; error: Error; }>();

	/*
	================
	slice

	A slab range holding data, written in place.
	================
	*/
	function slice( gpu: GPUDevice, made: Made, store: BufferSlice, data: Float32Array | Uint32Array ) {
		made.slices.push( store );
		const { buffer, offset } = store.binding;
		gpu.queue.writeBuffer( buffer, offset, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength );
		return store;
	}

	/*
	================
	buffer

	A buffer of the upload's own holding data.
	================
	*/
	function buffer( gpu: GPUDevice, made: Made, label: string, data: Float32Array | Uint32Array, usage: number ) {
		const result = gpu.createBuffer( { label, size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST } );
		made.buffers.push( result );
		gpu.queue.writeBuffer( result, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength );
		return result;
	}

	/*
	================
	uploadStreams

	A skinned shader reads its per-vertex skin table by vertex_index,
	which a baseVertex would shift: skinned streams keep buffers of their
	own, one copy shared by every draw of an immutable mesh. A cloth stream
	shares the mesh's vertices and indices: the owner writes the stream
	into the draw's own skin table, never into them. Every other mesh is a
	slab range.
	================
	*/
	function uploadStreams( gpu: GPUDevice, made: Made, data: Geometry ): Streams {
		const isSkinned = skinned( data );
		made.mesh = isSkinned && !data.dynamicVertices ? meshes.acquire( gpu, data ) : undefined;
		if ( made.mesh ) return { vertices: made.mesh.vertices, indices: made.mesh.indices };
		const interleaved = packedVertices( data );
		if ( isSkinned ) {
			const vertices = buffer( gpu, made, "geometry-vertices", interleaved, GPUBufferUsage.VERTEX );
			const indices = buffer( gpu, made, "geometry-indices", data.indices, GPUBufferUsage.INDEX );
			return { vertices, indices, interleaved: keptVertices( data, interleaved ) };
		}
		const vertexStore = slice( gpu, made, stores.vertexSlabs.allocate( interleaved.byteLength ), interleaved );
		const indexStore = slice( gpu, made, stores.indexSlabs.allocate( data.indices.byteLength ), data.indices );
		return {
			vertices: vertexStore.binding.buffer,
			indices: indexStore.binding.buffer,
			vertexStore,
			indexStore,
			interleaved: keptVertices( data, interleaved )
		};
	}

	/*
	================
	uploadSkinning

	A skinned draw's skin table (the shared mesh's, or its own with the
	cloth slot map and stream) and its palette (the batch's shared one,
	or bones of its own); the defaults otherwise.
	================
	*/
	function uploadSkinning( gpu: GPUDevice, made: Made, request: UploadRequest, clothBase: number ): Skinning {
		const { data, paletteOffsets } = request, jointMaximum = jointMaximumOf( data );
		const skinning: Skinning = { skin: stores.defaultSkin, bones: stores.defaultBones, jointMaximum };
		if ( skinned( data ) ) {
			const own = !made.mesh || clothBase;
			const table = own ? packSkinTable( data, clothBase ) : undefined;
			skinning.skin = table ?
				buffer( gpu, made, "geometry-skin", table, GPUBufferUsage.STORAGE ) :
				made.mesh!.skin;
			skinning.bones = paletteOffsets ?
				sharedBones( made, data.bones! ) :
				buffer( gpu, made, "geometry-bones", data.bones!, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC );
		}
		if ( !paletteOffsets ) return skinning;
		if ( !made.palette ) throw Error( "Palette offsets require skinned geometry" );
		validatePaletteOffsets( paletteOffsets, skinning.bones.size, jointMaximum );
		return skinning;
	}

	/*
	================
	sharedBones

	The batch's shared palette of source, referenced by this draw.
	================
	*/
	function sharedBones( made: Made, source: Float32Array ): GPUBuffer {
		made.palette = palettes.acquire( source );
		made.palette.refs++;
		return made.palette.buffer;
	}

	/*
	================
	uploadInstances

	The draw's instance table (identity when data has none) and row states.
	================
	*/
	function uploadInstances( gpu: GPUDevice, made: Made, request: UploadRequest, clothBase: number ) {
		const { data, paletteOffsets } = request, instances = data.instances ?? new Float32Array( IDENTITY );
		const count = instances.length / MATRIX_FLOATS, capacity = instanceCapacity( count );
		const packed = tables.pack( instances, paletteOffsets, clothBase );
		// Only owned (unshared) bone palettes can present particles.
		const owned = skinned( data ) && !paletteOffsets;
		const storage = stores.instanceStore( capacity * INSTANCE_ROW_BYTES, owned );
		made.slices.push( storage );
		const rowStates = data.rowStates ? stores.rowStateStore( capacity ) : undefined;
		if ( rowStates ) made.slices.push( rowStates );
		if ( instances.byteLength ) {
			const { buffer: target, offset } = storage.binding;
			gpu.queue.writeBuffer( target, offset, packed.buffer as ArrayBuffer, packed.byteOffset, packed.byteLength );
		}
		return { count, capacity, owned, storage, rowStates };
	}

	/*
	================
	createDraw

	Lays every resource of request, then the draw and its record.
	================
	*/
	function createDraw( gpu: GPUDevice, made: Made, request: UploadRequest ): GeometryDraw {
		const { data, image, environmentImage } = request, mat = data.material;
		const streams = uploadStreams( gpu, made, data );
		const clothBase = data.clothStream ? data.positions.length / POSITION_FLOATS : 0;
		const transform = data.world ?
			undefined :
			slice( gpu, made, stores.transformSlabs.allocate( MATRIX_BYTES ), data.transform );
		const uniform: Binding = transform?.binding ?? stores.worldBinding;
		const table = uploadInstances( gpu, made, request, clothBase );
		const weather = data.weather ? ports.weatherParticles.binding( data.weather.region ) : undefined;
		checkCloth( data, clothBase );
		const skinning = uploadSkinning( gpu, made, request, clothBase );
		checkMaterialImages( data, environmentImage );
		const materialData = packMaterial( data, table.count, environmentImage );
		const material = data.dynamicMaterial ?
			dynamicSlice( made, materialData ) :
			slice( gpu, made, stores.materialSlabs.allocate( materialData.byteLength ), materialData );
		const rowStates = table.rowStates?.binding, state = geometryPipelineState( mat );
		const fold = foldOf( data, materialData );
		const surface = { sceneFloat: ports.scene.floatScene, msaa: ports.scene.msaaScene };
		const pipeline = ports.pipelines( state, surface, variantOf( { rowStates, weather, fold } ) );
		const bones: GPUBufferBinding = skinning.bones === stores.defaultBones ?
			stores.defaultBonesBinding :
			Object.freeze( { buffer: skinning.bones } );
		const source: BindingSource = {
			uniform,
			material: material.binding,
			rowStates,
			weather,
			fold,
			clampedSampling: clampedSampling( mat, data.uvs ),
			image,
			skin: skinning.skin,
			environmentImage,
			drawn: { instances: table.storage.binding, bones }
		};
		const draw = new DeviceDraw(
			{
				deferredParticle: mat?.deferredParticle,
				blended: mat?.sky ? false : mat?.blend ?? false,
				pipeline,
				vertices: streams.vertices,
				indices: streams.indices,
				baseVertex: (streams.vertexStore?.binding.offset ?? 0) / VERTEX_BYTES,
				firstIndex: (streams.indexStore?.binding.offset ?? 0) / INDEX_BYTES,
				count: data.indices.length
			},
			bindings.drawBinding( source, pipeline ),
			table.capacity,
			table.count
		);
		if ( data.weather ) {
			ports.weatherParticles.attach( data.weather.region, draw, Float32Array.from( data.weather.uvs ) );
		}
		acquireImages( image, environmentImage );
		registry.buffers.set( draw, made.buffers );
		if ( made.mesh ) meshes.bind( draw, made.mesh );
		const meta: DrawMeta = {
			...source,
			water: !!mat?.water,
			state,
			instances: table.storage.binding,
			stores: {
				transform,
				material,
				instances: table.storage,
				rowStates: table.rowStates,
				owned: table.owned,
				vertices: streams.vertexStore,
				indices: streams.indexStore
			},
			dynamic: !!data.dynamicVertices,
			...(data.dynamicVertices ? { vertices: streams.interleaved } : {}),
			vertexFloats: data.positions.length / POSITION_FLOATS * VERTEX_FLOATS,
			bones: skinning.bones,
			clothBase,
			clothSlots: data.clothStream?.length ?? 0,
			boneBytes: skinning.bones.size,
			cpuUploads: !ports.particles || skinning.bones === stores.defaultBones || !!made.palette,
			indexBytes: data.indices.byteLength,
			palette: made.palette,
			jointMaximum: skinning.jointMaximum,
			textureFactorOffset: textureFactorOffset( materialData ),
			paletteStride: paletteStride( materialData ),
			dynamicMaterial: !!data.dynamicMaterial,
			selection: draw
		};
		registry.metadata.set( draw, meta );
		return draw;
	}

	/*
	================
	dynamicSlice

	A dynamic material's range: its every byte goes through the staged
	mirror, which flushMaterials sends before the next frame submit.
	================
	*/
	function dynamicSlice( made: Made, data: Float32Array ): BufferSlice {
		const store = stores.dynamicMaterialSlabs.allocate( data.byteLength );
		made.slices.push( store );
		stores.dynamicMaterialSlabs.write( store, data, data.byteLength );
		return store;
	}

	/*
	================
	acquireImages

	The draw binds its images until release; a released image is refused
	here, before the draw is recorded.
	================
	*/
	function acquireImages( image: ImageDraw | undefined, environmentImage: ImageDraw | undefined ) {
		if ( image ) images.acquire( image );
		if ( !environmentImage ) return;
		try {
			images.acquire( environmentImage );
		} catch ( error ) {
			if ( image ) images.drop( image );
			throw error;
		}
	}

	/*
	================
	unwind

	A failed upload's palette, mesh, buffers and ranges go.
	================
	*/
	function unwind( made: Made ) {
		palettes.release( made.palette );
		meshes.release( made.mesh );
		for ( const item of made.buffers ) item.destroy();
		for ( const item of made.slices ) ports.retire( item );
	}

	/*
	================
	reportScope
	================
	*/
	function reportScope( error: GPUError | null ) {
		if ( error ) fail( error.message );
	}

	/*
	================
	retireStores

	A released draw's slab ranges.
	================
	*/
	function retireStores( meta: DrawMeta ) {
		const owned = meta.stores;
		for ( const store of [ owned.transform, owned.vertices, owned.indices, owned.rowStates ] ) {
			if ( store ) ports.retire( store );
		}
		ports.retire( owned.material );
		ports.retire( owned.instances );
	}

	return {
		/*
		================
		upload
		================
		*/
		upload( request: UploadRequest ): GeometryDraw {
			const gpu = current(), made: Made = { buffers: [], slices: [] };
			gpu.pushErrorScope( "validation" );
			try {
				return createDraw( gpu, made, request );
			} catch ( error ) {
				unwind( made );
				throw error;
			} finally {
				gpu.popErrorScope().then( reportScope ).catch( fail );
			}
		},
		/*
		================
		releasedDraw
		================
		*/
		releasedDraw( draw: GeometryDraw ) {
			const released = releasedDraws.get( draw );
			if ( released === undefined ) return undefined;
			if ( typeof released === "number" ) return { atMs: released, stack: "" };
			return { atMs: released.atMs, stack: released.error.stack ?? "" };
		},
		/*
		================
		release

		The releasing stack names the owner if another one still lists the
		draw; it is captured only with releaseStacks on. The first record is
		kept: a repeated release must not hide the original. The stack is
		formatted only if a stale draw is reported; region retirement
		releases many.
		================
		*/
		release( draw: GeometryDraw ) {
			if ( !releasedDraws.has( draw ) ) {
				const atMs = performance.now();
				releasedDraws.set( draw, releaseStacks ? { atMs, error: new Error( "geometry release" ) } : atMs );
			}
			shadows.forget( draw );
			if ( draw instanceof DeviceDraw ) {
				ports.indexCull.forget( draw );
				ports.objectCull.forget( draw );
				ports.weatherParticles.detach( draw );
			}
			for ( const item of registry.buffers.get( draw ) ?? [] ) ports.retire( item );
			const meta = registry.metadata.get( draw );
			if ( meta ) retireStores( meta );
			palettes.release( meta?.palette );
			meshes.releaseDraw( draw );
			if ( meta?.image ) images.drop( meta.image );
			if ( meta?.environmentImage ) images.drop( meta.environmentImage );
			ports.particles?.release( draw );
			registry.buffers.delete( draw );
			registry.metadata.delete( draw );
		}
	};
}

export type GeometryLifetime = ReturnType<typeof createGeometryLifetime>;
