/*
===========================================================================

frame.ts - the frame owner: render passes and bundles

Records and submits one frame's passes (world, overlays, UI, portraits)
from the prepared draw lists, retaining render bundles while their inputs
are unchanged.

===========================================================================
*/
import { BLOOM_BLEND_BYTE } from "@/engine/foundation/rendering/blend-state";
import { issueIndexedDraw } from "@/engine/foundation/rendering/indexed-draw";
import type {
	FrameCommands,
	FrameOwner,
	ImageDraw,
	GeometryDraw,
	UiDraw,
	FlareDraw,
	PersistentWorld
} from "@/engine/runtime/renderer/internal/gpu-contract";

// Draws a static block bundle records (recordPersistent).
const PERSISTENT_RUN = 64;
// Large runs amortize playback. Split a broken run at an old adjacency
// break, but keep a floor so a particle storm cannot make one bundle per draw.
const MIN_RUN = 8, MAX_RUN = 32;

interface RecordedRun {
	draws: readonly GeometryDraw[];
	counts: readonly number[];
	bindings: readonly GPUBindGroup[];
	pipelines: readonly GPURenderPipeline[];
	indirects: readonly (GPUBuffer | null)[];
	bundle: GPURenderBundle;
}

// Limit the cost of a new tail without multiplying tiny playback lists.
const LABEL_RUN = 24;

/*
================
recordUi

Each encoder begins without bindings. Painter's order is unchanged.
================
*/
function recordUi( commands: FrameCommands, draws: UiDraw[], start: number, end: number ) {
	const encoder = commands.createBundleEncoder();
	let pipeline: GPURenderPipeline | undefined, binding: GPUBindGroup | undefined;
	for ( let i = start; i < end; i++ ) {
		const draw = draws[i]!;
		if ( pipeline !== draw.pipeline ) {
			encoder.setPipeline( draw.pipeline );
			pipeline = draw.pipeline;
		}
		if ( binding !== draw.binding ) {
			encoder.setBindGroup( 0, draw.binding );
			binding = draw.binding;
		}
		encoder.draw( 6, draw.count, 0, draw.first );
	}
	return encoder.finish();
}

/*
================
createUiBundles

A UI draw is published once. The packer can issue equivalent new objects
when a different layer gains a run. Compare the encoded fields within
this layer, including the absolute offset in shared quad storage.
================
*/
function createUiBundles( commands: FrameCommands, layer: UiDraw["layer"] ) {
	const draws: UiDraw[] = [], bundles: GPURenderBundle[] = [];
	const size = layer === "world" ? LABEL_RUN : Infinity;
	return ( ui: readonly UiDraw[] ): GPURenderBundle[] | null => {
		let end = 0, start = 0, index = 0, changed = false;
		for ( let i = 0; i < ui.length; i++ ) {
			const draw = ui[i]!;
			if ( draw.layer !== layer || !draw.count ) continue;
			const old = draws[end];
			if ( old !== draw ) {
				changed ||= !old || old.pipeline !== draw.pipeline || old.binding !== draw.binding ||
					old.first !== draw.first || old.count !== draw.count;
				draws[end] = draw;
			}
			if ( ++end - start < size ) continue;
			if ( changed ) bundles[index] = recordUi( commands, draws, start, end );
			index++;
			start = end;
			changed = false;
		}
		if ( start < end ) {
			if ( changed || draws.length !== end ) bundles[index] = recordUi( commands, draws, start, end );
			index++;
		}
		draws.length = end;
		bundles.length = index;
		return index ? bundles : null;
	};
}

/*
================
drawList

Draws a prepared geometry list into a pass, in order.
================
*/
function drawList( pass: GPURenderPassEncoder, draws: readonly GeometryDraw[] ) {
	for ( const draw of draws ) {
		if ( draw.indexCount <= 0 || draw.instanceCount <= 0 ) continue;
		pass.setPipeline( draw.pipeline );
		pass.setBindGroup( 0, draw.binding );
		pass.setVertexBuffer( 0, draw.vertices );
		pass.setIndexBuffer( draw.indices, "uint32" );
		issueIndexedDraw( pass, draw );
	}
}
/*
================
createFrame
================
*/
export function createFrame( commands: FrameCommands ): FrameOwner {
	// D3DRS_BLENDFACTOR as the native device holds it: white until the first
	// bloom composite sets it (SWorld_CompositeBloom 8AA560), which never
	// restores it. BLENDFACTOR blends read it in every geometry pass.
	let blendFactor: GPUColor = [ 1, 1, 1, 1 ];
	const bloomBlendFactor: GPUColor = [
		BLOOM_BLEND_BYTE / 255,
		BLOOM_BLEND_BYTE / 255,
		BLOOM_BLEND_BYTE / 255,
		1
	];
	const background = createUiBundles( commands, "background" );
	const foreground = createUiBundles( commands, undefined );
	const labels = createUiBundles( commands, "world" );
	let recordedUi: readonly UiDraw[] = [],
		uiBundle: GPURenderBundle[] | null = null,
		backgroundBundle: GPURenderBundle[] | null = null,
		worldUiBundle: GPURenderBundle[] | null = null;
	let recordedFlares: FlareDraw["entries"] | null = null, flareBundle: GPURenderBundle | null = null;
	// Each run's bundle under the draw that heads it, for the heads of the
	// last frame only (pruneHeads): a record holds its run's draws, so a
	// record kept after its head stopped heading a run held released draws,
	// and they had headed older records in turn.
	const geometryBundles = new Map<GeometryDraw, RecordedRun>();
	// Position within a previous recording, never a pointer to a neighbour.
	// Only a miss consults these, so stable frames pay no extra map probes.
	const positions = new WeakMap<GeometryDraw, number>();
	let position = 0;
	let anchors = new Set<GeometryDraw>(), nextAnchors = new Set<GeometryDraw>();
	// The frame's drawable geometry, refilled every frame.
	const live: GeometryDraw[] = [];
	let recordedImage: ImageDraw | undefined, imageBundle: GPURenderBundle | null = null;
	/*
	================
	bundleCurrent

	True when cached still records live[start..end): the same draws, with
	the same counts, bindings and indirect arguments buffers (a culled
	draw's counts live in its buffer, which may be regrown). The
	pipeline and the argument offset can also change in place.
	================
	*/
	function bundleCurrent( cached: RecordedRun, start: number, end: number ): boolean {
		if ( cached.draws.length !== end - start ) return false;
		for ( let i = 0; i < end - start; i++ ) {
			const draw = live[start + i]!;
			if (
				draw !== cached.draws[i] || draw.binding !== cached.bindings[i] ||
				draw.pipeline !== cached.pipelines[i] || draw.indirect !== cached.indirects[i] ||
				!countsCurrent( draw, cached.counts, i )
			) return false;
		}
		return true;
	}
	/*
	================
	countsCurrent

	An indirect draw's recording reads its counts from its arguments: only
	a direct draw's recorded counts can go stale.
	================
	*/
	function countsCurrent( draw: GeometryDraw, counts: readonly number[], i: number ): boolean {
		if ( draw.indirect ) return draw.indirectOffset === counts[i * 2];
		return draw.indexCount === counts[i * 2] && draw.instanceCount === counts[i * 2 + 1];
	}
	/*
	================
	pruneHeads

	Drops the records of the heads that anchored the previous frame but no
	run of this one. Without it a long-lived draw (terrain, a standing
	character) that once headed a run kept that run's released draws, each
	of which kept the run it had headed: a party hunt kept about 88,000
	released draws, their buffers and release records after ten minutes.
	================
	*/
	function pruneHeads( previous: ReadonlySet<GeometryDraw>, current: ReadonlySet<GeometryDraw> ) {
		previous.forEach( head => {
			if ( !current.has( head ) ) geometryBundles.delete( head );
		} );
	}
	/*
	================
	encodeRun

	One bundle drawing run in order, each state set only when it changes.
	================
	*/
	function encodeRun( run: readonly GeometryDraw[] ): GPURenderBundle {
		const encoder = commands.createBundleEncoder( true, true );
		let pipeline: GPURenderPipeline | undefined, binding: GPUBindGroup | undefined;
		let vertices: GPUBuffer | undefined, indices: GPUBuffer | undefined;
		for ( const draw of run ) {
			if ( pipeline !== draw.pipeline ) {
				encoder.setPipeline( draw.pipeline );
				pipeline = draw.pipeline;
			}
			if ( binding !== draw.binding ) {
				encoder.setBindGroup( 0, draw.binding );
				binding = draw.binding;
			}
			if ( vertices !== draw.vertices ) {
				encoder.setVertexBuffer( 0, draw.vertices );
				vertices = draw.vertices;
			}
			if ( indices !== draw.indices ) {
				encoder.setIndexBuffer( draw.indices, "uint32" );
				indices = draw.indices;
			}
			issueIndexedDraw( encoder, draw );
		}
		return encoder.finish();
	}
	// Bundles recorded so far: the walked lists' runs and the static runs.
	let geometryRecords = 0, persistentRecords = 0;
	// Each static run's bundles (PersistentWorld), kept while the runs'
	// revision and the watched draws' state revision hold.
	const persistentBundles = new WeakMap<
		readonly GeometryDraw[],
		{ revision: number; drawRevision: number; bundles: GPURenderBundle[]; }
	>();
	/*
	================
	recordPersistent

	Appends one static run's bundles, re-recorded only when the runs or a
	watched draw's binding, pipeline or arguments buffer changed: the owning
	cull chooses the counts (the GPU arguments buffer, or a CPU verdict
	announced through DeviceDraw.countsSelected), so no per-draw comparison
	is needed.
	================
	*/
	function recordPersistent( bundles: GPURenderBundle[], block: readonly GeometryDraw[], world: PersistentWorld ) {
		let cached = persistentBundles.get( block );
		if ( !cached || cached.revision !== world.revision || cached.drawRevision !== world.drawRevision ) {
			const recorded: GPURenderBundle[] = [];
			for ( let start = 0; start < block.length; start += PERSISTENT_RUN ) {
				recorded.push( encodeRun( block.slice( start, start + PERSISTENT_RUN ) ) );
				persistentRecords++;
			}
			cached = { revision: world.revision, drawRevision: world.drawRevision, bundles: recorded };
			persistentBundles.set( block, cached );
		}
		for ( const bundle of cached.bundles ) bundles.push( bundle );
	}
	/*
	================
	recordGeometry

	Appends to bundles the retained bundles that replay first and draws in
	order. Retain bounded contiguous runs: individual bundles add submission
	overhead; one whole-world bundle makes a terrain change re-record the
	entire city. Run starts are this frame's anchors (nextAnchors), so a
	frame may record several lists before the anchors swap.
	================
	*/
	function recordGeometry(
		bundles: GPURenderBundle[],
		draws: readonly GeometryDraw[],
		first?: GeometryDraw,
		from = 0,
		to = draws.length
	) {
		// Retain the scratch capacity between frames, dropping references to
		// every old tail even when this segment is now empty.
		let length = 0;
		if ( first && first.indexCount > 0 && first.instanceCount > 0 ) live[length++] = first;
		for ( let i = from; i < to; i++ ) {
			const draw = draws[i]!;
			if ( draw.indexCount > 0 && draw.instanceCount > 0 ) live[length++] = draw;
		}
		live.length = length;
		for ( let start = 0; start < length; ) {
			const head = live[start]!;
			let cached = geometryBundles.get( head );
			// Replay a whole matching run without probing its interior for
			// anchors. Let short tails grow so repeated appends stay batched.
			let end = start + (cached?.draws.length ?? 0);
			if (
				!cached || end > length || (end < length && end - start < MIN_RUN) ||
				!bundleCurrent( cached, start, end )
			) {
				end = Math.min( start + MIN_RUN, length );
				// A sort can move an intact group of translucent draws. At its
				// new boundary start a reusable run, in exact painter's order.
				let prior = positions.get( live[end - 1]! );
				while ( end < length && end - start < MAX_RUN && !anchors.has( live[end]! ) ) {
					const at = positions.get( live[end]! );
					if ( prior === undefined ? at !== undefined : at !== prior + 1 ) break;
					prior = at;
					end++;
				}
				const run = live.slice( start, end ), counts: number[] = [];
				const bindings: GPUBindGroup[] = [], indirects: (GPUBuffer | null)[] = [];
				const pipelines: GPURenderPipeline[] = [];
				position++;
				for ( const draw of run ) {
					positions.set( draw, ++position );
					counts.push( draw.indirect ? draw.indirectOffset : draw.indexCount, draw.instanceCount );
					bindings.push( draw.binding );
					pipelines.push( draw.pipeline );
					indirects.push( draw.indirect );
				}
				cached = { draws: run, counts, bindings, pipelines, indirects, bundle: encodeRun( run ) };
				geometryRecords++;
				geometryBundles.set( head, cached );
			}
			bundles.push( cached.bundle );
			nextAnchors.add( head );
			start = end;
		}
	}
	return {
		stats: () => ({ geometryRecords, persistentRecords }),
		/*
		================
		draw
		================
		*/
		draw(
			view,
			image,
			geometry,
			depth,
			world = [],
			ui = [],
			preview = [],
			flares,
			thunder,
			portrait,
			doll,
			partyPortraits = [],
			frameId,
			deferred,
			bloom,
			reflection,
			experimental,
			presentation,
			persistent
		) {
			const sceneScale = experimental?.sceneScale;
			const msaa = experimental?.msaa;
			// The brightness stage (#3908) is the outermost scene target:
			// inner stages resolve into it, and while it is on the labels,
			// the UI and everything else presented composes into it too -
			// its gamma pass writes the presented frame last.
			const brightness = experimental?.brightness;
			const sceneView = bloom?.view ?? experimental?.hdr?.view ?? sceneScale?.view ?? brightness?.view ?? view;
			const composedView = brightness ? brightness.view : view;
			const uiDepth = sceneScale?.frameDepth ?? depth;
			// The HDR stage resolves the world before UI. Its float target can
			// then be reused for an independently composited character preview.
			const hdrScene = !!experimental?.hdr;
			// The MSAA stage renders the scene into its 4x colour and resolves
			// into the stage chain's own scene view; every later pass, and the
			// UI, read the resolved target single-sampled.
			//
			// resolvedScene: the stages whose scene must be resolved (tone
			// mapped, upscaled, brightness-resolved or multisample-resolved)
			// before the world labels
			// draw, so the labels move to the full-resolution label pass.
			// separateScene: every stage that renders the scene away from the
			// frame target (those, plus the bloom capture), so the labels, the
			// background and the UI wait for a later pass instead of the main
			// pass or the deferred tail.
			const resolvedScene = hdrScene || !!sceneScale || !!msaa || !!brightness;
			const separateScene = !!bloom || resolvedScene;
			if ( ui !== recordedUi ) {
				backgroundBundle = background( ui );
				uiBundle = foreground( ui );
				worldUiBundle = labels( ui );
				recordedUi = ui;
			}
			if ( image !== recordedImage ) {
				imageBundle = null;
				if ( image ) {
					const encoder = commands.createBundleEncoder( true, true );
					encoder.setPipeline( image.pipeline );
					encoder.setBindGroup( 0, image.binding );
					encoder.draw( 6 );
					imageBundle = encoder.finish();
				}
				recordedImage = image;
			}
			const bundles: GPURenderBundle[] = imageBundle ? [ imageBundle ] : [];
			// A new set, not a cleared one: both anchor sets live for many
			// frames, and a long-lived set's next table is old-generation garbage.
			nextAnchors = new Set();
			if ( persistent ) {
				// Each static run between the walked draws ordered around it.
				let next = 0, first = geometry;
				for ( let k = 0; k < persistent.blocks.length; k++ ) {
					const at = persistent.at[k]!;
					recordGeometry( bundles, world, first, next, at );
					first = undefined;
					recordPersistent( bundles, persistent.blocks[k]!, persistent );
					next = at;
				}
				recordGeometry( bundles, world, first, next );
			} else recordGeometry( bundles, world, geometry );
			const previousAnchors = anchors;
			anchors = nextAnchors;
			nextAnchors = previousAnchors;
			pruneHeads( previousAnchors, anchors );
			if ( (flares?.entries ?? null) !== recordedFlares ) {
				recordedFlares = flares?.entries ?? null;
				flareBundle = null;
				if ( recordedFlares ) {
					const encoder = commands.createBundleEncoder( false );
					for ( const draw of recordedFlares ) {
						if ( draw.count <= 0 ) continue;
						encoder.setPipeline( draw.pipeline );
						encoder.setBindGroup( 0, draw.binding );
						encoder.draw( draw.count, 1, 0, draw.index );
					}
					flareBundle = encoder.finish();
				}
			}
			// The light effects behind an occlusion query (deferred) draw after
			// the world, before the labels and the UI. On a frame with no query
			// due (every frame but one in 500 ms, AAEA80) they draw at the end of
			// the main pass: a tail pass of their own reloaded and stored the
			// whole colour and depth target again for a few sprites, about as
			// much GPU time as the world itself at 3808x1892. Their continuation
			// is prepared before the frame's particle prepare, so its emitters
			// are dispatched with the main pass's. A query frame keeps the tail:
			// the query reads the finished scene depth and the continuation
			// draws after it (AEBD90). So does MSAA (the continuation's
			// pipelines are single-sampled).
			const mergedTail = deferred && !deferred.asynchronous && !msaa ? deferred.prepare() : null;
			if ( mergedTail instanceof Promise ) throw Error( "Unexpected asynchronous deferred pass" );
			const encoder = commands.createEncoder(), timing = commands.beginTiming?.( frameId );
			commands.prepare?.( encoder, timing );
			// The sun cascade renders before anything shades its receivers.
			experimental?.sunShadow?.encode( encoder, experimental.casters ?? [], timing );
			reflection?.encode( encoder );
			const portraitPreview = portrait;
			for ( const portrait of [ portraitPreview, ...partyPortraits, doll ] ) {
				if ( portrait ) {
					const pass = encoder.beginRenderPass( {
						timestampWrites: timing?.pass( portrait === doll ? "equipment-doll" : "portrait-128" ),
						label: portrait === doll ? "equipment-doll" : "portrait-128",
						colorAttachments: [ {
							view: portrait.target,
							clearValue: { r: 0, g: 0, b: 0, a: 0 },
							loadOp: "clear",
							storeOp: "store"
						} ],
						depthStencilAttachment: {
							view: portrait.depth,
							depthClearValue: 1,
							depthLoadOp: "clear",
							depthStoreOp: "discard"
						}
					} );
					pass.setBlendConstant( blendFactor );
					drawList( pass, portrait.draws );
					pass.end();
				}
			}
			// The passes after this one that read the scene depth: the flare
			// probe, the deferred tail, the occlusion and labels drawn apart
			// from the scene. With none this frame the depth is never stored,
			// and under MSAA its 4x samples are never resolved either.
			const fireworks = depth ? experimental?.fireworks : undefined;
			const sceneDepthRead = !!flares || (!!deferred && !mergedTail) || !!experimental?.ao || !!fireworks ||
				(separateScene && !!worldUiBundle);
			// Drawn over the finished scene, under the background and the UI.
			const overlaid = !!flares || !!thunder || !!fireworks;
			const pass = encoder.beginRenderPass( {
				timestampWrites: timing?.pass( "main-pass" ),
				label: "main-pass",
				...(depth ?
					{
						depthStencilAttachment: {
							view: msaa ? msaa.depth : depth,
							depthClearValue: 1,
							depthLoadOp: "clear" as const,
							depthStoreOp: sceneDepthRead ? "store" as const : "discard" as const
						}
					} :
					{}),
				colorAttachments: [ {
					view: msaa ? msaa.view : sceneView,
					...(msaa ? { resolveTarget: sceneView } : {}),
					clearValue: { r: 0.035, g: 0.07, b: 0.09, a: 1 },
					loadOp: "clear",
					storeOp: msaa ? "discard" as const : "store" as const
				} ]
			} );
			pass.setBlendConstant( blendFactor );
			if ( bundles.length ) pass.executeBundles( bundles );
			if ( mergedTail ) drawList( pass, mergedTail );
			// Natively everything draws here; any separate scene or the
			// deferred tail moves the labels, background and UI later.
			const sceneDrawsUi = !separateScene && (!deferred || !!mergedTail);
			if ( sceneDrawsUi ) {
				if ( worldUiBundle ) pass.executeBundles( worldUiBundle );
				if ( !overlaid ) {
					if ( backgroundBundle ) pass.executeBundles( backgroundBundle );
					if ( !preview.length && uiBundle ) pass.executeBundles( uiBundle );
				}
			}
			pass.end();
			// The multisampled depth cannot be resolved by the driver: write the
			// samples' minimum into the scene's single-sampled depth now,
			// before the deferred tail, the flare probe and the labels read it,
			// and only when one of them does. The render-scale stage upscales
			// this depth as it always does.
			if ( msaa && depth && sceneDepthRead ) msaa.resolveDepth( encoder, depth );
			/*
			================
			previewPass

			The character preview draws over fresh depth after every consumer
			of the scene depth. HDR uses the float target cleared transparent;
			natively it composes directly into the frame as before.
			================
			*/
			const previewPass = ( encoder: GPUCommandEncoder, color: GPUTextureView ) => {
				const previewDepth = hdrScene ? depth : uiDepth;
				const overlay = encoder.beginRenderPass( {
					timestampWrites: timing?.pass( "character-preview" ),
					label: "character-preview",
					...(previewDepth ?
						{
							depthStencilAttachment: {
								view: previewDepth,
								depthClearValue: 1,
								depthLoadOp: "clear" as const,
								depthStoreOp: "discard" as const
							}
						} :
						{}),
					colorAttachments: [ {
						view: color,
						loadOp: hdrScene ? "clear" : "load",
						clearValue: [ 0, 0, 0, 0 ],
						storeOp: "store"
					} ]
				} );
				overlay.setBlendConstant( blendFactor );
				drawList( overlay, preview );
				if ( !hdrScene && uiBundle ) overlay.executeBundles( uiBundle );
				overlay.end();
			};
			/*
			================
			finish
			================
			*/
			const finish = ( encoder: GPUCommandEncoder, extra: readonly GeometryDraw[] = [] ) => {
				if ( deferred && !mergedTail ) {
					commands.prepare?.( encoder, timing );
					const tail = encoder.beginRenderPass( {
						label: "deferred-particles",
						timestampWrites: timing?.pass( "deferred-particles" ),
						colorAttachments: [ { view: sceneView, loadOp: "load", storeOp: "store" } ],
						...(depth ?
							{
								depthStencilAttachment: {
									view: depth,
									depthLoadOp: "load" as const,
									depthStoreOp:
										flares || experimental?.ao || fireworks || (separateScene && worldUiBundle) ?
											"store" as const :
											"discard" as const
								}
							} :
							{})
					} );
					tail.setBlendConstant( blendFactor );
					drawList( tail, extra );
					if ( !separateScene && worldUiBundle ) tail.executeBundles( worldUiBundle );
					if ( !separateScene && !overlaid && backgroundBundle ) {
						tail.executeBundles( backgroundBundle );
					}
					if ( !separateScene && !overlaid && !preview.length && uiBundle ) {
						tail.executeBundles( uiBundle );
					}
					tail.end();
				}
				if ( fireworks ) fireworks.encode( encoder, sceneView, depth! );
				if ( thunder ) {
					const overlay = encoder.beginRenderPass( {
						timestampWrites: timing?.pass( "weather-thunder" ),
						label: "weather-thunder",
						colorAttachments: [ { view: sceneView, loadOp: "load", storeOp: "store" } ]
					} );
					overlay.setBlendConstant( blendFactor );
					overlay.setPipeline( thunder.pipeline );
					overlay.setBindGroup( 0, thunder.binding );
					overlay.draw( 6 );
					overlay.end();
				}
				// Ambient occlusion (experimental, #2094): this frame's
				// stored depth totals into the factor the NEXT frame's
				// surfaces sample (binding 15) - the one-frame lag is the
				// design (the alternative is a depth prepass). It reads
				// the depth after the scene and particle passes and ahead
				// of every post chain; while off the owner is absent and
				// the depth above was discarded as natively.
				if ( experimental?.ao && depth ) experimental.ao.encode( encoder, depth );
				// The inner stages resolve into the brightness intermediate
				// while it is on; what is presented after them composes into
				// it as well, and the gamma pass writes the frame last.
				const sceneTarget = brightness && sceneView !== brightness.view ? brightness.view : view;
				bloom?.encode( encoder, sceneTarget );
				if ( bloom ) blendFactor = bloomBlendFactor;
				// Without bloom the HDR stage owns its tone-map pass; with it,
				// the chain's copy-back step already tonemapped into the frame.
				if ( !bloom && experimental?.hdr ) experimental.hdr.encode( encoder, sceneTarget );
				else if ( !bloom && sceneScale ) sceneScale.resolve( encoder, sceneTarget );
				if ( flares ) {
					const compute = encoder.beginComputePass( {
						timestampWrites: timing?.pass( "flare-visibility" ),
						label: "flare-visibility"
					} );
					compute.setPipeline( flares.compute );
					compute.setBindGroup( 0, flares.binding );
					compute.dispatchWorkgroups( 1 );
					compute.end();
					const overlay = encoder.beginRenderPass( {
						timestampWrites: timing?.pass( "flare-chain" ),
						label: "flare-chain",
						colorAttachments: [ { view: composedView, loadOp: "load", storeOp: "store" } ]
					} );
					overlay.setBlendConstant( blendFactor );
					if ( flareBundle ) overlay.executeBundles( [ flareBundle ] );
					overlay.end();
				}
				// Port-only, not native: labels keep full-resolution pixels and
				// scene occlusion after HDR, reduced-resolution or MSAA scene
				// rendering. The render-scale depth is upscaled here; the MSAA
				// depth was already resolved right after the scene pass.
				if ( resolvedScene && worldUiBundle ) sceneScale?.resolveDepth( encoder );
				// Any separate scene draws its world labels first in the HUD
				// pass, over the scene depth it loads (#2952: one pass, not a
				// labels pass and a HUD pass). Only the labels depth-test; the
				// background and UI pipelines compare "always" and never write
				// depth, so loading instead of clearing changes no pixel.
				const hudDrawsLabels = separateScene && !!worldUiBundle;
				if ( overlaid || separateScene ) {
					const hud = encoder.beginRenderPass( {
						timestampWrites: timing?.pass( "hud-after-flares" ),
						label: "hud-after-flares",
						...(uiDepth ?
							{
								depthStencilAttachment: {
									view: uiDepth,
									depthClearValue: 1,
									depthLoadOp: hudDrawsLabels ? "load" as const : "clear" as const,
									depthStoreOp: "discard" as const
								}
							} :
							{}),
						colorAttachments: [ { view: composedView, loadOp: "load", storeOp: "store" } ]
					} );
					if ( hudDrawsLabels ) hud.executeBundles( worldUiBundle! );
					if ( backgroundBundle ) hud.executeBundles( backgroundBundle );
					if ( !preview.length && uiBundle ) hud.executeBundles( uiBundle );
					hud.end();
				}
				if ( preview.length ) {
					if ( experimental?.hdr ) {
						// Port-only, not native: preserve background -> preview ->
						// foreground without sending authored UI through the curve.
						previewPass( encoder, experimental.hdr.view );
						experimental.hdr.encodePreview( encoder, composedView );
						if ( uiBundle ) {
							const foreground = encoder.beginRenderPass( {
								label: "hdr-preview-ui",
								colorAttachments: [ { view: composedView, loadOp: "load", storeOp: "store" } ],
								...(uiDepth ?
									{
										depthStencilAttachment: {
											view: uiDepth,
											depthClearValue: 1,
											depthLoadOp: "clear" as const,
											depthStoreOp: "discard" as const
										}
									} :
									{})
							} );
							foreground.executeBundles( uiBundle );
							foreground.end();
						}
					} else previewPass( encoder, composedView );
				}
				// The gamma ramp covers the whole presented image (the native
				// SetDeviceGammaRamp is a display ramp): with a step chosen,
				// the brightness pass is the frame's final colour pass, after
				// the labels, the UI and the preview composed into its
				// intermediate. At Normal there is no stage and no pass.
				if ( brightness ) brightness.encode( encoder, view );
				// Preserve every pass and depth operation above. Only append the
				// final presentation here instead of submitting it separately.
				presentation?.encodePresent( encoder );
				const query = timing?.resolve();
				if ( query ) {
					encoder.resolveQuerySet( query.query, 0, query.count, query.resolve, 0 );
					encoder.copyBufferToBuffer( query.resolve, 0, query.read, 0, query.count * 8 );
				}
				commands.submit( encoder.finish() );
				timing?.submitted();
			};
			if ( !deferred || mergedTail ) return finish( encoder );
			if ( deferred.asynchronous ) {
				commands.submit( encoder.finish() );
				return Promise.resolve( deferred.prepare() ).then( extra => finish( commands.createEncoder(), extra ) );
			}
			const extra = deferred.prepare();
			if ( extra instanceof Promise ) throw Error( "Unexpected asynchronous deferred pass" );
			return finish( encoder, extra );
		}
	};
}
