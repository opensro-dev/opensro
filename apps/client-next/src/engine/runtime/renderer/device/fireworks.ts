/*
===========================================================================

fireworks.ts - the firework passes and their targets

Port-only, custom (SRO_FIREWORKS). Owns the star table, the shells of the
frame, a float target the fireworks are drawn into, the glow chain over it
and the pass that lays both over the scene. Nothing exists before the
first show, and release() lets the targets go when the last one is over.

The passes read the finished scene depth, never write it: stars go behind
houses and hills, and the light they throw reaches the ground.

===========================================================================
*/

import {
	GLOW_WGSL,
	INSTANCE_BITS,
	LIGHT_WGSL,
	MAX_LIGHTS,
	PARTICLE_WGSL,
	SMOKE_PUFFS,
	TRAIL_STEPS
} from "./fireworks-shader";
import type { FireworksDraw, FireworksFrame } from "../internal/gpu-contract";
import { destroyNow, type Retire } from "./retirement";

const LIGHT_FORMAT: GPUTextureFormat = "rgba16float";
// Floats of a shell record and of the view block ahead of its lights.
export const SHELL_FLOATS = 36;
const VIEW_FLOATS = 52;
const LIGHT_FLOATS = 8;
const MAX_SHELLS = 160;
// The fireworks' own picture is no higher than this: past it the stars
// gain nothing and the glow costs four times as much.
const MOST_ROWS = 1200;
const GLOW_LEVELS = 6;
const QUAD = 4;
// The one triangle that covers a target.
const SCREEN = 3;
// The light pass is laid twice: an 8-bit target holds a factor of two.
const LIGHT_LAYERS = 2;
// The night's fall for a player who finds a show already burning.
const NIGHTFALL_SECONDS = 1.5;

const ADD: GPUBlendState = {
	color: { srcFactor: "one", dstFactor: "one" },
	alpha: { srcFactor: "one", dstFactor: "one" }
};
const COVER: GPUBlendState = {
	color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
	alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }
};
const MULTIPLY: GPUBlendState = {
	color: { srcFactor: "dst", dstFactor: "one" },
	alpha: { srcFactor: "zero", dstFactor: "one" }
};
const DARKEN: GPUBlendState = {
	color: { srcFactor: "dst", dstFactor: "zero" },
	alpha: { srcFactor: "zero", dstFactor: "one" }
};
const LAY: GPUBlendState = {
	color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
	alpha: { srcFactor: "zero", dstFactor: "one" }
};

type OwnStages = Record<
	"heaven" | "smoke" | "flash" | "trail" | "spark" | "head" | "shrink" | "widen",
	GPURenderPipeline
>;
type SceneStages = Record<"dusk" | "light" | "compose", GPURenderPipeline> & { readonly layers: number; };

type Targets = {
	readonly width: number;
	readonly height: number;
	readonly textures: readonly GPUTexture[];
	readonly picture: GPUTextureView;
	readonly glow: readonly GPUTextureView[];
	readonly shrink: readonly GPUBindGroup[];
	readonly widen: readonly GPUBindGroup[];
	readonly compose: GPUBindGroup;
};

/*
================
together

The named pipelines once every one has compiled.
================
*/
function together<Name extends string>( making: Record<Name, Promise<GPURenderPipeline>> ) {
	const names = Object.keys( making ) as Name[], made = {} as Record<Name, GPURenderPipeline>;
	return Promise.all( names.map( name => making[name] ) ).then( pipelines => {
		names.forEach( ( name, i ) => made[name] = pipelines[i]! );
		return made;
	} );
}

/*
================
createFireworks
================
*/
export function createFireworks( device: GPUDevice, stars: Float32Array<ArrayBuffer>, retire: Retire = destroyNow ) {
	const viewBuffer = device.createBuffer( {
		label: "fireworks-view",
		size: (VIEW_FLOATS + MAX_LIGHTS * LIGHT_FLOATS) * 4,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
	} );
	const shellBuffer = device.createBuffer( {
		label: "fireworks-shells",
		size: MAX_SHELLS * SHELL_FLOATS * 4,
		usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
	} );
	const starBuffer = device.createBuffer( {
		label: "fireworks-stars",
		size: stars.byteLength,
		usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST
	} );
	device.queue.writeBuffer( starBuffer, 0, stars );
	const sampler = device.createSampler( { minFilter: "linear", magFilter: "linear" } );
	const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
	const particleLayout = device.createBindGroupLayout( {
		entries: [
			{ binding: 0, visibility: both, buffer: {} },
			{ binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
			{ binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
			{ binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } }
		]
	} );
	const lightLayout = device.createBindGroupLayout( {
		entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } }
		]
	} );
	const glowLayout = device.createBindGroupLayout( {
		entries: [
			{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
			{ binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
			{ binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} }
		]
	} );
	const particles = device.createShaderModule( { label: "fireworks-particles", code: PARTICLE_WGSL } );
	const lights = device.createShaderModule( { label: "fireworks-light", code: LIGHT_WGSL } );
	const glows = device.createShaderModule( { label: "fireworks-glow", code: GLOW_WGSL } );
	/*
	================
	pipeline
	================
	*/
	function pipeline(
		layout: GPUBindGroupLayout,
		module: GPUShaderModule,
		stages: readonly [string, string],
		format: GPUTextureFormat,
		blend?: GPUBlendState,
		constants?: Record<string, number>
	) {
		const screen = stages[0] === "screen";
		return device.createRenderPipelineAsync( {
			label: "fireworks-" + stages[1],
			layout: device.createPipelineLayout( { bindGroupLayouts: [ layout ] } ),
			vertex: { module, entryPoint: stages[0] },
			fragment: {
				module,
				entryPoint: stages[1],
				targets: [ blend ? { format, blend } : { format } ],
				...(constants && { constants })
			},
			primitive: { topology: screen ? "triangle-list" : "triangle-strip" }
		} );
	}
	// Compiling them takes a slow card a third of a second: the browser does it
	// beside the frames, and the show stays dark until all are there. A
	// browser that refuses one shows no fireworks and runs on.
	let own: OwnStages | null = null;
	const starting = together( {
		heaven: pipeline( particleLayout, particles, [ "heaven", "heavenLight" ], LIGHT_FORMAT, ADD ),
		smoke: pipeline( particleLayout, particles, [ "smoke", "smokeCover" ], LIGHT_FORMAT, COVER ),
		flash: pipeline( particleLayout, particles, [ "flash", "flashLight" ], LIGHT_FORMAT, ADD ),
		trail: pipeline( particleLayout, particles, [ "trail", "trailLight" ], LIGHT_FORMAT, ADD ),
		spark: pipeline( particleLayout, particles, [ "spark", "sparkLight" ], LIGHT_FORMAT, ADD ),
		head: pipeline( particleLayout, particles, [ "head", "headLight" ], LIGHT_FORMAT, ADD ),
		shrink: pipeline( glowLayout, glows, [ "screen", "shrink" ], LIGHT_FORMAT ),
		widen: pipeline( glowLayout, glows, [ "screen", "widen" ], LIGHT_FORMAT, ADD )
	} ).then( made => own = made );
	starting.catch( () => undefined );
	// The passes over the scene, per format of its target; null while they
	// compile.
	const overScene = new Map<GPUTextureFormat, SceneStages | null>();
	const viewValues = new Float32Array( VIEW_FLOATS + MAX_LIGHTS * LIGHT_FLOATS );
	let targets: Targets | null = null, disposed = false;
	// The show's time at its first drawn frame.
	let shownFrom: number | null = null;
	let boundDepth: GPUTextureView | null = null, particleBinding: GPUBindGroup, lightBinding: GPUBindGroup;

	/*
	================
	release
	================
	*/
	function release() {
		for ( const texture of targets?.textures ?? [] ) retire( texture );
		targets = null;
		boundDepth = null;
		shownFrom = null;
	}

	/*
	================
	glowBinding
	================
	*/
	function glowBinding( source: GPUTextureView, second: GPUTextureView ) {
		return device.createBindGroup( {
			layout: glowLayout,
			entries: [
				{ binding: 0, resource: source },
				{ binding: 1, resource: sampler },
				{ binding: 2, resource: second }
			]
		} );
	}

	/*
	================
	fit

	The picture and its glow levels for a scene of this size.
	================
	*/
	function fit( sceneWidth: number, sceneHeight: number ): Targets {
		const share = Math.min( 1, MOST_ROWS / sceneHeight );
		const width = Math.max( 1, Math.round( sceneWidth * share ) ),
			height = Math.max( 1, Math.round( sceneHeight * share ) );
		if ( targets?.width === width && targets.height === height ) return targets;
		for ( const texture of targets?.textures ?? [] ) retire( texture );
		const textures = Array.from( { length: GLOW_LEVELS + 1 }, ( _, level ) =>
			device.createTexture( {
				label: level ? "fireworks-glow-" + level : "fireworks-picture",
				size: [ Math.max( 1, width >> level ), Math.max( 1, height >> level ) ],
				format: LIGHT_FORMAT,
				usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
			} ) );
		const views = textures.map( texture => texture.createView() );
		const glow = views.slice( 1 );
		targets = {
			width,
			height,
			textures,
			picture: views[0]!,
			glow,
			shrink: glow.map( ( _, i ) => glowBinding( views[i]!, views[i]! ) ),
			widen: glow.slice( 1 ).map( ( view, i ) => glowBinding( view, glow[i + 1]! ) ),
			compose: glowBinding( views[0]!, glow[0]! )
		};
		return targets;
	}

	/*
	================
	bindDepth
	================
	*/
	function bindDepth( depth: GPUTextureView ) {
		if ( boundDepth === depth ) return;
		boundDepth = depth;
		particleBinding = device.createBindGroup( {
			layout: particleLayout,
			entries: [
				{ binding: 0, resource: { buffer: viewBuffer } },
				{ binding: 1, resource: { buffer: shellBuffer } },
				{ binding: 2, resource: { buffer: starBuffer } },
				{ binding: 3, resource: depth }
			]
		} );
		lightBinding = device.createBindGroup( {
			layout: lightLayout,
			entries: [ { binding: 0, resource: { buffer: viewBuffer } }, { binding: 1, resource: depth } ]
		} );
	}

	/*
	================
	scenePipelines
	================
	*/
	function scenePipelines( format: GPUTextureFormat ): SceneStages | null {
		const made = overScene.get( format );
		if ( made !== undefined ) return made;
		overScene.set( format, null );
		const layers = format === LIGHT_FORMAT ? 1 : LIGHT_LAYERS, at = { AT_ONCE: Number( layers === 1 ) };
		together( {
			dusk: pipeline( lightLayout, lights, [ "screen", "dusk" ], format, DARKEN ),
			light: pipeline( lightLayout, lights, [ "screen", "worldLight" ], format, MULTIPLY, at ),
			compose: pipeline( glowLayout, glows, [ "screen", "compose" ], format, LAY )
		} ).then( stages => overScene.set( format, { ...stages, layers } ) ).catch( () => undefined );
		return null;
	}

	/*
	================
	writeFrame
	================
	*/
	function writeFrame( frame: FireworksFrame, fitted: Targets ) {
		shownFrom ??= frame.time;
		viewValues.set( frame.matrix, 0 );
		viewValues.set( frame.inverse, 16 );
		viewValues.set( frame.eye, 32 );
		viewValues[35] = frame.pixelAngle * frame.height / fitted.height;
		viewValues.set( frame.right, 36 );
		viewValues[39] = frame.unit;
		viewValues.set( frame.up, 40 );
		viewValues[43] = frame.height / fitted.height;
		viewValues[44] = fitted.width;
		viewValues[45] = fitted.height;
		viewValues[46] = Math.min( MAX_LIGHTS, frame.lights.length / LIGHT_FLOATS );
		viewValues[47] = frame.time;
		// Whoever comes late, or waited for the pipelines, sees the night fall
		// too instead of finding it there from one frame to the next.
		viewValues[48] = frame.night * Math.min( 1, (frame.time - shownFrom) / NIGHTFALL_SECONDS );
		viewValues.set( frame.lights, VIEW_FLOATS );
		device.queue.writeBuffer( viewBuffer, 0, viewValues );
		device.queue.writeBuffer(
			shellBuffer,
			0,
			frame.shells,
			0,
			Math.min( MAX_SHELLS, frame.rows.length ) * SHELL_FLOATS
		);
	}

	/*
	================
	drawShells
	================
	*/
	function drawShells( pass: GPURenderPassEncoder, { rows, night }: FireworksFrame, stages: OwnStages ) {
		const one = ( vertices: number, instances: number, i: number ) => {
			if ( instances > 0 ) pass.draw( vertices, instances, 0, i << INSTANCE_BITS );
		};
		const each = ( stage: GPURenderPipeline, vertices: number, count: ( row: typeof rows[number] ) => number ) => {
			pass.setPipeline( stage );
			rows.forEach( ( row, i ) => one( vertices, count( row ), i ) );
		};
		pass.setBindGroup( 0, particleBinding );
		const all = ( stage: GPURenderPipeline, instances: number ) => {
			pass.setPipeline( stage );
			pass.draw( QUAD, instances );
		};
		if ( night > 0 ) all( stages.heaven, 1 );
		if ( rows.some( row => row.smoke ) ) all( stages.smoke, rows.length * SMOKE_PUFFS );
		if ( rows.some( row => row.flash ) ) all( stages.flash, rows.length );
		each( stages.trail, (TRAIL_STEPS + 1) * 2, row => row.trail ? row.stars : 0 );
		each( stages.spark, QUAD, row => row.stars * row.sparks );
		each( stages.head, QUAD, row => row.stars );
	}

	/*
	================
	screenPass
	================
	*/
	function screenPass(
		encoder: GPUCommandEncoder,
		label: string,
		target: GPUTextureView,
		stage: GPURenderPipeline,
		binding: GPUBindGroup,
		load: GPULoadOp
	) {
		const pass = encoder.beginRenderPass( {
			label,
			colorAttachments: [ { view: target, loadOp: load, storeOp: "store" } ]
		} );
		pass.setPipeline( stage );
		pass.setBindGroup( 0, binding );
		pass.draw( SCREEN );
		pass.end();
	}

	/*
	================
	lightScene

	The night over the scene, then the shells' light on it.
	================
	*/
	function lightScene(
		encoder: GPUCommandEncoder,
		scene: GPUTextureView,
		frame: FireworksFrame,
		stages: SceneStages
	) {
		if ( frame.night <= 0 && !frame.lights.length ) return;
		const pass = encoder.beginRenderPass( {
			label: "fireworks-light",
			colorAttachments: [ { view: scene, loadOp: "load", storeOp: "store" } ]
		} );
		pass.setBindGroup( 0, lightBinding );
		if ( frame.night > 0 ) {
			pass.setPipeline( stages.dusk );
			pass.draw( SCREEN );
		}
		if ( frame.lights.length ) {
			pass.setPipeline( stages.light );
			pass.draw( SCREEN, stages.layers );
		}
		pass.end();
	}

	return {
		/*
		================
		prepare

		The frame's fireworks, ready to be laid over a scene of the given
		format; nothing while their pipelines compile.
		================
		*/
		prepare( frame: FireworksFrame, format: GPUTextureFormat ): FireworksDraw | undefined {
			if ( disposed ) throw Error( "Fireworks owner disposed" );
			const stages = scenePipelines( format ), shells = own;
			if ( !stages || !shells ) return undefined;
			const fitted = fit( frame.width, frame.height );
			writeFrame( frame, fitted );
			return {
				/*
				================
				encode
				================
				*/
				encode( encoder, scene, depth ) {
					bindDepth( depth );
					lightScene( encoder, scene, frame, stages );
					const pass = encoder.beginRenderPass( {
						label: "fireworks",
						colorAttachments: [ {
							view: fitted.picture,
							loadOp: "clear",
							clearValue: [ 0, 0, 0, 0 ],
							storeOp: "store"
						} ]
					} );
					drawShells( pass, frame, shells );
					pass.end();
					fitted.glow.forEach( ( view, i ) =>
						screenPass( encoder, "fireworks-shrink", view, shells.shrink, fitted.shrink[i]!, "clear" )
					);
					for ( let i = fitted.widen.length - 1; i >= 0; i-- ) {
						screenPass(
							encoder,
							"fireworks-widen",
							fitted.glow[i]!,
							shells.widen,
							fitted.widen[i]!,
							"load"
						);
					}
					screenPass( encoder, "fireworks-compose", scene, stages.compose, fitted.compose, "load" );
				}
			};
		},
		release,
		// Settles when the pipelines are there, or one was refused.
		ready: starting,
		/*
		================
		dispose
		================
		*/
		dispose() {
			if ( disposed ) return;
			disposed = true;
			release();
			for ( const buffer of [ viewBuffer, shellBuffer, starBuffer ] ) buffer.destroy();
		}
	};
}
