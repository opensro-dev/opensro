/*
===========================================================================

geometry-bindings.ts - how a draw binds, and its pass siblings

Owns the one funnel every geometry bind group goes through (drawBinding),
the state those groups capture (the scene surface, the samplers, the sun
cascade's and the ambient occlusion's views, the water reflection), the
walks that rebind every live draw when that state changes, and the
sibling draws other passes draw with: the single-sampled siblings of the
MSAA stage, the fullscreen preview's coverage siblings and the water
reflection's capture draws. A sibling borrows its source's buffers and
follows its binding revision.

A draw uploaded with rowStates binds its row-state table (binding 16)
and its pipelines' shader variant reads it; a weather draw binds its
drop region (binding 17). Every other draw keeps the plain shader and a
bind group without either.
A draw with a fold (geometry-folds.ts) draws with that folded shader in
every pass but the water reflection's capture.

===========================================================================
*/
import type { GeometryDraw, ImageDraw } from "../internal/gpu-contract";
import { DeviceDraw } from "./device-draw";
import type { ImageLeases } from "./images";
import { MSAA_SAMPLE_COUNT } from "./msaa";
import type { GeometryPipelineState, GeometryVariant, SceneSurface } from "./pipelines";
import type { Retire } from "./retirement";
import { createWaterReflection } from "./water-reflection";
import type { GeometryShadows, SceneState } from "./geometry-shadows";
import type { DrawMeta, DrawRegistry } from "./geometry-types";

// The bind group's entries (geometry shaders, pipelines.ts).
const BIND_UNIFORM = 0;
const BIND_INSTANCES = 1;
const BIND_MATERIAL = 2;
const BIND_SAMPLER = 3;
const BIND_IMAGE = 4;
const BIND_ENVIRONMENT = 5;
const BIND_SKIN = 6;
const BIND_BONES = 7;
const BIND_SECOND_IMAGE = 8;
const BIND_REFLECTION = 9;
const BIND_REFLECTION_UNIFORM = 10;
const BIND_LIGHTMAP_SAMPLER = 11;
const BIND_WATER_SAMPLER = 12;
const BIND_CASCADE = 13;
const BIND_CASCADE_SAMPLER = 14;
const BIND_OCCLUSION = 15;
const BIND_ROW_STATES = 16;
const BIND_WEATHER = 17;
// The scene target's colour format while the HDR stage runs.
const HDR_FORMAT: GPUTextureFormat = "rgba16float";
// The highest texture detail setting (0..2).
const MAX_DETAIL = 2;
// One opaque white texel (rgba8).
const WHITE_TEXEL = Uint8Array.of( 255, 255, 255, 255 );
const WHITE_ROW_BYTES = 4;

/*
================
BindingSource

What a draw's bind group is built from: its record, or the record an
upload is about to keep.
================
*/
export type BindingSource = Pick<
	DrawMeta,
	| "uniform"
	| "material"
	| "rowStates"
	| "compacted"
	| "weather"
	| "fold"
	| "clampedSampling"
	| "image"
	| "skin"
	| "environmentImage"
	| "drawn"
>;
type SiblingCache = WeakMap<GeometryDraw, { source: GPUBindGroup; draw: GeometryDraw; }>;
export type Pipelines = (
	state: GeometryPipelineState,
	surface?: SceneSurface,
	variant?: GeometryVariant
) => GPURenderPipeline;
type Sampling = ( filtered: boolean, detail: number, anisotropic: boolean ) => GPUSampler;

/*
================
BindingPorts
================
*/
export type BindingPorts = {
	created: GPUDevice;
	current: () => GPUDevice;
	registry: DrawRegistry;
	pipelines: Pipelines;
	images: ImageLeases;
	environment: GPUBuffer;
	worldSampler: GPUSampler;
	lightmapSampler: GPUSampler;
	sampling?: Sampling;
	lightmapSampling?: ( anisotropic: boolean ) => GPUSampler;
	format: GPUTextureFormat;
	scene: SceneState;
	shadows: GeometryShadows;
	defaultSkin: GPUBuffer;
	retire: Retire;
};

/*
================
variantOf

The shader variant a draw's record needs. The water reflection's capture
clips at the water plane, which a fold leaves out: a capture never folds.
================
*/
export function variantOf(
	meta: Pick<DrawMeta, "rowStates" | "weather" | "fold">,
	capture = false
): GeometryVariant | undefined {
	return meta.rowStates ? "rows" : meta.weather ? "weather" : capture ? undefined : meta.fold;
}

/*
================
variantBinding

That variant's own binding: 16, a draw's row states; 17, a weather draw's
drop region.
================
*/
function variantBinding( meta: Pick<DrawMeta, "rowStates" | "weather" | "compacted"> ): GPUBindGroupEntry[] {
	if ( meta.rowStates ) {
		return [ { binding: BIND_ROW_STATES, resource: meta.compacted?.rowStates ?? meta.rowStates } ];
	}
	return meta.weather ? [ { binding: BIND_WEATHER, resource: meta.weather } ] : [];
}

/*
================
liveCounts

sibling with draw's live counts and arguments: a culled draw's arguments
buffer may have been regrown since the sibling was made.
================
*/
function liveCounts( sibling: GeometryDraw, draw: GeometryDraw ): GeometryDraw {
	return {
		...sibling,
		indexCount: draw.indexCount,
		instanceCount: draw.instanceCount,
		indirect: draw.indirect,
		indirectOffset: draw.indirectOffset
	};
}

/*
================
createGeometryBindings
================
*/
export function createGeometryBindings( ports: BindingPorts ) {
	// One read a port (not a destructuring), so the execution map follows each
	// callback the ports carry (tools/execution/facts.mjs).
	const created = ports.created;
	const current = ports.current;
	const registry = ports.registry;
	const pipelines = ports.pipelines;
	const images = ports.images;
	const environment = ports.environment;
	const scene = ports.scene;
	const shadows = ports.shadows;
	const defaultSkin = ports.defaultSkin;
	let { worldSampler, lightmapSampler } = ports;
	// 8BA130 fixes water MIN/MAG to linear independently of the video filter.
	const waterSampler = worldSampler;
	let filtered = true, detail = MAX_DETAIL, anisotropic = false;
	const waterReflection = createWaterReflection( created, ports.format, ports.retire );
	const reflectedBindings: SiblingCache = new WeakMap();
	const previewBindings: SiblingCache = new WeakMap();
	const singleSampledBindings: SiblingCache = new WeakMap();
	const white = created.createTexture( {
		size: [ 1, 1 ],
		format: "rgba8unorm",
		usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
	} );
	created.queue.writeTexture( { texture: white }, WHITE_TEXEL, { bytesPerRow: WHITE_ROW_BYTES }, [ 1, 1 ] );
	// Bindings 13/14, the sun cascade every world draw samples: while the
	// stage is off the draws bind a 1x1 depth view and the gated shader
	// branch never samples it, so its contents are irrelevant and the
	// native frame is untouched; while it is on, the draws bind the real
	// cascade view. No encoder is spent clearing a view nothing reads.
	const shadowCompare = created.createSampler( {
		compare: "less",
		minFilter: "linear",
		magFilter: "linear",
		addressModeU: "clamp-to-edge",
		addressModeV: "clamp-to-edge"
	} );
	const shadowDummy = created.createTexture( {
		label: "sun-shadow-dummy",
		size: [ 1, 1 ],
		format: "depth24plus",
		usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
	} );
	const shadowDummyView = shadowDummy.createView();
	// Binding 15, the ambient occlusion factor (experimental, #2094):
	// while the stage is off the draws bind the 1x1 white view (factor
	// 1, no occlusion) and the gated shader read never samples it;
	// while it is on, the blurred factor's view (device.ts installs it
	// through refreshAmbientOcclusion when the view changes).
	const aoDummyView = white.createView();
	// A view belongs to the underlying GPU texture, even when an image
	// handle is recycled. A device replacement has a fresh resource table.
	const imageViews = new WeakMap<GPUTexture, GPUTextureView>();
	let aoBoundView = aoDummyView;

	/*
	================
	imageView

	image's texture as a 2d array view, or the white texel's.
	================
	*/
	function imageView( image: ImageDraw | undefined ): GPUTextureView {
		const texture = image ? images.texture( image ) : white;
		let view = imageViews.get( texture );
		if ( !view ) {
			view = texture.createView( { dimension: "2d-array" } );
			imageViews.set( texture, view );
		}
		return view;
	}

	/*
	================
	sharedEntries

	The entries every draw binds alike: the water reflection, the samplers,
	the sun cascade and the occlusion factor. A capture (the reflection's
	own pass) binds white for the mirror and the capture uniform.
	================
	*/
	function sharedEntries( capture: boolean ): GPUBindGroupEntry[] {
		const cascade = scene.shadowEnabled ? shadows.sun().cascadeView() : shadowDummyView;
		const mirror = capture ? aoDummyView : waterReflection.view() ?? aoDummyView;
		const reflection = capture ? waterReflection.capture : waterReflection.main;
		return [
			{ binding: BIND_REFLECTION, resource: mirror },
			{ binding: BIND_REFLECTION_UNIFORM, resource: { buffer: reflection } },
			{ binding: BIND_LIGHTMAP_SAMPLER, resource: lightmapSampler },
			{ binding: BIND_WATER_SAMPLER, resource: waterSampler },
			{ binding: BIND_CASCADE, resource: cascade },
			{ binding: BIND_CASCADE_SAMPLER, resource: shadowCompare },
			{ binding: BIND_OCCLUSION, resource: aoBoundView }
		];
	}

	/*
	================
	drawBinding

	A draw's bind group against pipeline, from what it draws (drawn): the
	one place a live draw's binding is built.
	================
	*/
	function drawBinding( source: BindingSource, pipeline: GPURenderPipeline, capture = false ): GPUBindGroup {
		return current().createBindGroup( {
			layout: pipeline.getBindGroupLayout( 0 ),
			entries: [
				...sharedEntries( capture ),
				{ binding: BIND_UNIFORM, resource: source.uniform },
				{ binding: BIND_INSTANCES, resource: source.compacted?.instances ?? source.drawn.instances },
				{ binding: BIND_MATERIAL, resource: source.material },
				...variantBinding( source ),
				{ binding: BIND_SAMPLER, resource: source.clampedSampling ? lightmapSampler : worldSampler },
				{ binding: BIND_IMAGE, resource: imageView( source.image ) },
				{ binding: BIND_ENVIRONMENT, resource: { buffer: environment } },
				{ binding: BIND_SKIN, resource: { buffer: source.skin ?? defaultSkin } },
				{ binding: BIND_BONES, resource: source.drawn.bones },
				{ binding: BIND_SECOND_IMAGE, resource: imageView( source.environmentImage ) }
			]
		} );
	}

	/*
	================
	rebindEveryDraw

	A shared binding (the samplers, the sun cascade, the occlusion factor,
	the water mirror) now names another resource. Bind groups hold their
	resources, so every draw rebinds against its current pipeline through
	the one drawBinding funnel.
	================
	*/
	function rebindEveryDraw() {
		for ( const [draw, meta] of registry.metadata ) {
			DeviceDraw.rebind( meta.selection, drawBinding( meta, draw.pipeline ) );
		}
	}

	/*
	================
	passSibling

	One draw's single-sampled sibling. Borrows buffers without changing
	source handles; bindings follow their source revision and counts are
	refreshed for each prepared frame.
	================
	*/
	function passSibling( draw: GeometryDraw, bindings: SiblingCache, previewCoverage: boolean ): GeometryDraw {
		const meta = registry.metadata.get( draw );
		if ( !meta || !registry.buffers.has( draw ) ) throw Error( "Unknown or released sibling draw" );
		let cached = bindings.get( draw );
		if ( !cached || cached.source !== draw.binding ) {
			const surface = { sceneFloat: scene.floatScene, fullscreenPreview: previewCoverage };
			const pipeline = pipelines( meta.state, surface, variantOf( meta ) );
			cached = { source: draw.binding, draw: { ...draw, pipeline, binding: drawBinding( meta, pipeline ) } };
			bindings.set( draw, cached );
		}
		return { ...liveCounts( cached.draw, draw ), instanceCapacity: draw.instanceCapacity };
	}

	/*
	================
	reflectedDraw

	draw's water reflection capture sibling; null for water itself and
	deferred particles, which never appear in the image.
	================
	*/
	function reflectedDraw( draw: GeometryDraw ): GeometryDraw | null {
		const meta = registry.metadata.get( draw );
		if ( !meta || meta.water || draw.deferredParticle ) return null;
		let cached = reflectedBindings.get( draw );
		if ( !cached || cached.source !== draw.binding ) {
			const surface = { sceneFloat: scene.floatScene, msaa: scene.msaaScene };
			const pipeline = pipelines( meta.state, surface, variantOf( meta, true ) );
			const binding = drawBinding( meta, pipeline, true );
			cached = { source: draw.binding, draw: { ...draw, pipeline, binding } };
			reflectedBindings.set( draw, cached );
		}
		return liveCounts( cached.draw, draw );
	}

	return {
		drawBinding,
		rebindEveryDraw,
		/*
		================
		hdrPreview

		Port-only, not native: only the fullscreen preview resolve consumes
		coverage alpha. Portrait and doll UI textures retain authored alpha.
		The preview pass is single-sampled, so the MSAA stage needs siblings
		here even without HDR.
		================
		*/
		hdrPreview( draws: readonly GeometryDraw[] ): readonly GeometryDraw[] {
			if ( !scene.floatScene && !scene.msaaScene ) return draws;
			return draws.map( draw => passSibling( draw, previewBindings, scene.floatScene ) );
		},
		/*
		================
		singleSampled

		Port-only, not native: the siblings of the MSAA stage's 4x draws for
		passes that stay single-sampled (portraits, dolls, deferred particles).
		================
		*/
		singleSampled( draws: readonly GeometryDraw[] ): readonly GeometryDraw[] {
			if ( !scene.msaaScene ) return draws;
			return draws.map( draw => passSibling( draw, singleSampledBindings, false ) );
		},
		/*
		================
		waterReflection

		Capture variants share geometry and palettes, but use an independent
		bind group. The native orbit camera preserves handedness; 8BA130
		selects D3DCULL_CCW (clockwise fronts). Water never appears in its own
		image.
		================
		*/
		waterReflection(
			input: { matrix?: Float32Array; height: number; above: boolean; seconds: number; },
			draws: readonly GeometryDraw[]
		) {
			const { matrix, height, above, seconds } = input;
			if ( waterReflection.update( matrix, height, above, seconds ) ) rebindEveryDraw();
			if ( !matrix ) return undefined;
			const reflected: GeometryDraw[] = [];
			for ( const draw of draws ) {
				const sibling = reflectedDraw( draw );
				if ( sibling ) reflected.push( sibling );
			}
			return {
				encode( encoder: GPUCommandEncoder ) {
					waterReflection.encode( encoder, reflected );
				}
			};
		},
		/*
		================
		textureOptions
		================
		*/
		textureOptions( nextFiltered: boolean, nextDetail: number, nextAnisotropic = anisotropic ) {
			if ( filtered === nextFiltered && detail === nextDetail && anisotropic === nextAnisotropic ) return;
			if ( !Number.isInteger( nextDetail ) || nextDetail < 0 || nextDetail > MAX_DETAIL ) {
				throw Error( "Invalid texture detail" );
			}
			filtered = nextFiltered;
			detail = nextDetail;
			anisotropic = nextAnisotropic;
			if ( !ports.sampling ) throw Error( "Texture settings capability unavailable" );
			worldSampler = ports.sampling( filtered, detail, anisotropic );
			if ( ports.lightmapSampling ) lightmapSampler = ports.lightmapSampling( anisotropic );
			rebindEveryDraw();
		},
		/*
		================
		sceneBindings

		The scene surface flip: every live draw moves to the pipeline of the
		current scene format and sample count (a new implicit layout, so a
		new binding), and the water mirror reformats to match the reflected
		pass. Nothing renders between the flip and the walk's completion.
		================
		*/
		sceneBindings( sceneFloat: boolean, sceneMsaa = false ) {
			if ( scene.floatScene === sceneFloat && scene.msaaScene === sceneMsaa ) return;
			scene.floatScene = sceneFloat;
			scene.msaaScene = sceneMsaa;
			waterReflection.reformat( sceneFloat ? HDR_FORMAT : ports.format, sceneMsaa ? MSAA_SAMPLE_COUNT : 1 );
			for ( const meta of registry.metadata.values() ) {
				const pipeline = pipelines( meta.state, { sceneFloat, msaa: sceneMsaa }, variantOf( meta ) );
				DeviceDraw.repipeline( meta.selection, pipeline, drawBinding( meta, pipeline ) );
			}
		},
		/*
		================
		refreshShadowBindings

		The sun cascade toggled: bindings 13/14 now name another view, so
		every draw rebinds against its current pipeline. The selected target
		is bound before prepare() activates the first frame.
		================
		*/
		refreshShadowBindings( enabled: boolean ) {
			if ( scene.shadowEnabled === enabled ) return;
			scene.shadowEnabled = enabled;
			rebindEveryDraw();
		},
		/*
		================
		refreshAmbientOcclusion

		The ambient occlusion owner's per-frame answer (experimental,
		#2094): null while the stage is off or the scene has no size.
		The swap travels the same identity guard as the cascade's: the
		owner's blurred view is stable per scene size, so bindings stay
		valid across frames and only an enable, disable or resize
		refreshes them; the frame's render bundles ride on that
		stability.
		================
		*/
		refreshAmbientOcclusion( view: GPUTextureView | null ) {
			const next = view ?? aoDummyView;
			if ( next === aoBoundView ) return;
			aoBoundView = next;
			rebindEveryDraw();
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			waterReflection.dispose();
			white.destroy();
			shadowDummy.destroy();
		}
	};
}

export type GeometryBindings = ReturnType<typeof createGeometryBindings>;
