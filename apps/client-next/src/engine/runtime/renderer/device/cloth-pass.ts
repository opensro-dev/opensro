/*
===========================================================================

cloth-pass.ts - GPU cloth: cloth.ts's solver and cloth-stream.ts's
stream, in compute

A skinned cloth draw is drawn skinned, its solver-owned vertices read from
the stream in its own skin table (pipelines.ts: entry 2V + slot). The CPU
solver (cloth-stream.ts) built the pose's skeleton on every step frame to
anchor the pins, ran the solver and uploaded the entries. This pass does
all of that on the GPU, from the draw's own palette (written this frame
by the skeletal pass or the CPU upload, before this pass), so a step frame
builds no skeleton and uploads only its command:

- state a cloth (one draw): each slot's position, previous position,
  anchor and moved flag (STATE_FLOATS), kept on the GPU between frames;
- the mesh's plan (cloth-gpu-plan.ts): slots, integrated slots,
  constraints in solving order;
- a command a frame (cloth-schedule.ts): ops, steps, wind, gust bits.

One workgroup a cloth. Anchoring, integration and publishing run across
the workgroup; each constraint pass runs on one invocation, in order,
since each edge reads the corrections the edges before it made (cloth.ts
A779D3). The arithmetic is cloth.ts's in float32: its double-precision
sums before a rounding are float32 sums here, as the GPU skinning of the
body already differs from the CPU's.

The state belongs to the draw: a release (despawn, equipment change, a
teleport's new batch) forgets it, and a new draw starts with the
schedule's first frame.

===========================================================================
*/
import type { ClothGpuPlan } from "@/engine/foundation/animation/cloth-gpu-plan";
import {
	CLOTH_EDGE_WORDS,
	CLOTH_INTEGRATED_WORDS,
	CLOTH_PLAN_DAMPING,
	CLOTH_PLAN_EDGES,
	CLOTH_PLAN_EDGES_AT,
	CLOTH_PLAN_INTEGRATED,
	CLOTH_PLAN_INTEGRATED_AT,
	CLOTH_PLAN_SLOTS,
	CLOTH_PLAN_SLOTS_AT,
	CLOTH_SLOT_NORMAL,
	CLOTH_SLOT_PIN,
	CLOTH_SLOT_REST,
	CLOTH_SLOT_VERTEX,
	CLOTH_SLOT_WORDS
} from "@/engine/foundation/animation/cloth-gpu-plan";
import {
	CLOTH_MAX_STEPS,
	CLOTH_OP_ANCHOR_INTEGRATED,
	CLOTH_OP_CLEAR_MOVED,
	CLOTH_OP_FIRST,
	CLOTH_OP_RESTART,
	CLOTH_OP_STEP,
	CLOTH_OP_STOP,
	type ClothCommand
} from "@/engine/foundation/animation/cloth-schedule";
import { CLOTH_STREAM_WORDS, STREAM_NORMAL, STREAM_POSITION } from "@/engine/foundation/animation/cloth-stream";
import type { GeometryDraw, GpuTimingFrame } from "../internal/gpu-contract";
import type { DrawRegistry } from "./geometry-types";
import { destroyNow, type Retire } from "./retirement";

// GPUShaderStage.COMPUTE (the WebGPU flag value): read here, not from the
// global, which a module may be created without (Node fakes).
const SHADER_STAGE_COMPUTE = 0x4;
const WORD_BYTES = 4;
// Invocations a cloth's workgroup.
const WORKGROUP = 64;
// A slot's state floats: position, previous, anchor, moved, two zeros.
const STATE_FLOATS = 12;
const STATE_PREVIOUS = 3;
const STATE_ANCHOR = 6;
const STATE_MOVED = 9;
// A command's words: op, steps, gust words a step, the stream's first
// skin entry, wind x y z, a zero, then the gust bits.
const PARAM_OP = 0;
const PARAM_STEPS = 1;
const PARAM_GUST_WORDS = 2;
const PARAM_STREAM = 3;
const PARAM_WIND = 4;
const PARAM_HEADER = 8;
// A skin entry: four joints, then four weights; the stream entry's flags
// word and normal (cloth-stream.ts).
const SKIN_WEIGHTS = 4;
const SKIN_INFLUENCES = 4;
const STREAM_FLAGS = 3;
const STREAM_NORMAL_AT = 4;
// The stream starts at twice the cloth base (cloth-stream.ts, markCloth).
const STREAM_START = 2;
// An instance row's vec4s before its opacity (geometry-instances.ts):
// opacity.y is the palette offset, opacity.z its flag.
const INSTANCE_OPACITY = 4;
// cloth.ts: passes, tolerance, the force step.
const CONSTRAINT_PASSES = 7;
const EXTENSION_TOLERANCE = 0.009999999776482582;
const FORCE_STEP = 0.00039999998989515007;
// The pass's bindings.
const BIND_PLAN = 0;
const BIND_STATE = 1;
const BIND_PARAMS = 2;
const BIND_SKIN = 3;
const BIND_BONES = 4;
const BIND_INSTANCES = 5;
const GUST_BITS = 32;
// The pass's own step after the schedule's ops: every read pin back on
// its anchor before the steps (cloth.ts advance).
const OP_REANCHOR = 64;
// The wind's floats.
const WIND_FLOATS = 3;

/*
================
clothShader
================
*/
const clothShader = `
@group(0) @binding(${BIND_PLAN}) var<storage, read> plan: array<u32>;
@group(0) @binding(${BIND_STATE}) var<storage, read_write> state: array<f32>;
@group(0) @binding(${BIND_PARAMS}) var<storage, read> params: array<u32>;
@group(0) @binding(${BIND_SKIN}) var<storage, read_write> skin: array<u32>;
@group(0) @binding(${BIND_BONES}) var<storage, read> bones: array<mat4x4f>;
@group(0) @binding(${BIND_INSTANCES}) var<storage, read> instances: array<vec4f>;
var<workgroup> sharedOp: u32;
var<workgroup> sharedSteps: u32;

fn slotRecord( s: u32 ) -> u32 {
	return plan[${CLOTH_PLAN_SLOTS_AT}u] + s * ${CLOTH_SLOT_WORDS}u;
}

fn streamWord( s: u32 ) -> u32 {
	return ( params[${PARAM_STREAM}u] + s ) * ${CLOTH_STREAM_WORDS}u;
}

fn planVector( at: u32 ) -> vec3f {
	return vec3f( bitcast<f32>( plan[at] ), bitcast<f32>( plan[at + 1u] ), bitcast<f32>( plan[at + 2u] ) );
}

fn stateVector( at: u32 ) -> vec3f {
	return vec3f( state[at], state[at + 1u], state[at + 2u] );
}

fn setState( at: u32, v: vec3f ) {
	state[at] = v.x;
	state[at + 1u] = v.y;
	state[at + 2u] = v.z;
}

// Row 0's palette: its offset when the row carries one, else the first.
fn paletteBase() -> u32 {
	let opacity = instances[${INSTANCE_OPACITY}u];
	if ( opacity.z > 0.0 ) {
		return u32( opacity.y );
	}
	return 0u;
}

// cloth-stream.ts anchor: slot s's skinned position into its anchor and,
// for a free vertex, its skinned normal into its stream entry.
fn anchor( s: u32 ) {
	let r = slotRecord( s );
	let entry = plan[r + ${CLOTH_SLOT_VERTEX}u] * ${CLOTH_STREAM_WORDS}u;
	let rest = vec4f( planVector( r + ${CLOTH_SLOT_REST}u ), 1.0 );
	let normal = vec4f( planVector( r + ${CLOTH_SLOT_NORMAL}u ), 0.0 );
	let base = paletteBase();
	var p = vec3f( 0.0 );
	var n = vec3f( 0.0 );
	for ( var j = 0u; j < ${SKIN_INFLUENCES}u; j++ ) {
		let w = bitcast<f32>( skin[entry + ${SKIN_WEIGHTS}u + j] );
		let m = bones[base + skin[entry + j]];
		p += select( vec3f( 0.0 ), ( m * rest ).xyz * w, w != 0.0 );
		n += select( vec3f( 0.0 ), ( m * normal ).xyz * w, w != 0.0 );
	}
	setState( s * ${STATE_FLOATS}u + ${STATE_ANCHOR}u, p );
	if ( plan[r + ${CLOTH_SLOT_PIN}u] != 0u ) {
		return;
	}
	let at = streamWord( s ) + ${STREAM_NORMAL_AT}u;
	skin[at] = bitcast<u32>( n.x );
	skin[at + 1u] = bitcast<u32>( n.y );
	skin[at + 2u] = bitcast<u32>( n.z );
}

// cloth-stream.ts update, stopping: the GPU skins the slot again.
fn clearFlags( s: u32 ) {
	skin[streamWord( s ) + ${STREAM_FLAGS}u] = 0u;
}

fn pinOf( s: u32 ) -> u32 {
	return plan[slotRecord( s ) + ${CLOTH_SLOT_PIN}u];
}

// The flags of the pins the last step moved go: they showed its position
// for that frame only.
fn clearMoved( s: u32 ) {
	let at = s * ${STATE_FLOATS}u + ${STATE_MOVED}u;
	if ( state[at] != 0.0 ) {
		skin[streamWord( s ) + ${STREAM_FLAGS}u] = 0u;
	}
	state[at] = 0.0;
}

// cloth.ts advance reset: position and previous at the anchor.
fn reset( s: u32 ) {
	let a = s * ${STATE_FLOATS}u;
	let anchored = stateVector( a + ${STATE_ANCHOR}u );
	setState( a, anchored );
	setState( a + ${STATE_PREVIOUS}u, anchored );
}

// cloth.ts advance: a pin's position back on its anchor.
fn reanchor( s: u32 ) {
	let a = s * ${STATE_FLOATS}u;
	setState( a, stateVector( a + ${STATE_ANCHOR}u ) );
}

// cloth.ts step: one integrated slot.
fn integrate( k: u32, stepIndex: u32 ) {
	let r = plan[${CLOTH_PLAN_INTEGRATED_AT}u] + k * ${CLOTH_INTEGRATED_WORDS}u;
	let a = plan[r] * ${STATE_FLOATS}u;
	let gustAt = ${PARAM_HEADER}u + stepIndex * params[${PARAM_GUST_WORDS}u] + k / ${GUST_BITS}u;
	let gust = ( ( params[gustAt] >> ( k % ${GUST_BITS}u ) ) & 1u ) != 0u;
	let wind = vec3f(
		bitcast<f32>( params[${PARAM_WIND}u] ),
		bitcast<f32>( params[${PARAM_WIND}u + 1u] ),
		bitcast<f32>( params[${PARAM_WIND}u + 2u] )
	);
	let gravity = vec3f( 0.0, bitcast<f32>( plan[r + 1u] ), 0.0 );
	let push = select( vec3f( 0.0 ), wind * bitcast<f32>( plan[r + 2u] ), gust );
	let acceleration = ( gravity + push ) * ${FORCE_STEP};
	let current = stateVector( a );
	let damping = bitcast<f32>( plan[${CLOTH_PLAN_DAMPING}u] );
	let velocity = ( current - stateVector( a + ${STATE_PREVIOUS}u ) ) * damping;
	setState( a + ${STATE_PREVIOUS}u, current );
	setState( a, current + ( velocity + acceleration ) );
}

// cloth.ts A779D3: one edge's extension correction; false when it was
// within tolerance.
fn constrain( edge: u32 ) -> bool {
	let e = plan[${CLOTH_PLAN_EDGES_AT}u] + edge * ${CLOTH_EDGE_WORDS}u;
	let a = plan[e] * ${STATE_FLOATS}u;
	let b = plan[e + 1u] * ${STATE_FLOATS}u;
	let d = stateVector( b ) - stateVector( a );
	let span = sqrt( dot( d, d ) );
	let extension = span - bitcast<f32>( plan[e + 2u] );
	if ( extension < ${EXTENSION_TOLERANCE} ) {
		return false;
	}
	let c = ( d / span ) * extension;
	setState( a, stateVector( a ) + c * bitcast<f32>( plan[e + 3u] ) );
	setState( b, stateVector( b ) - c * bitcast<f32>( plan[e + 4u] ) );
	return true;
}

fn constrainAll() {
	for ( var sweep = 0u; sweep < ${CONSTRAINT_PASSES}u; sweep++ ) {
		var corrected = false;
		for ( var edge = 0u; edge < plan[${CLOTH_PLAN_EDGES}u]; edge++ ) {
			corrected = constrain( edge ) || corrected;
		}
		if ( !corrected ) {
			return;
		}
	}
}

// cloth-stream.ts publish: a free slot always shows the solver; a pin
// only when a step moved it off its anchor; started clears the rest.
fn publish( s: u32, started: bool ) {
	let a = s * ${STATE_FLOATS}u;
	let pin = pinOf( s );
	let position = bitcast<vec3u>( stateVector( a ) );
	let moved = any( position != bitcast<vec3u>( stateVector( a + ${STATE_ANCHOR}u ) ) );
	let w = streamWord( s );
	if ( pin != 0u && !moved ) {
		skin[w + ${STREAM_FLAGS}u] = select( skin[w + ${STREAM_FLAGS}u], 0u, started );
		return;
	}
	if ( pin != 0u ) {
		state[a + ${STATE_MOVED}u] = 1.0;
	}
	skin[w] = position.x;
	skin[w + 1u] = position.y;
	skin[w + 2u] = position.z;
	skin[w + ${STREAM_FLAGS}u] = select( ${STREAM_POSITION}u, ${STREAM_POSITION | STREAM_NORMAL}u, pin == 0u );
}

fn eachSlot( lid: u32, op: u32 ) {
	let slots = plan[${CLOTH_PLAN_SLOTS}u];
	for ( var s = lid; s < slots; s += ${WORKGROUP}u ) {
		let pin = pinOf( s );
		if ( op == ${CLOTH_OP_CLEAR_MOVED}u ) { clearMoved( s ); }
		if ( op == ${CLOTH_OP_STOP}u ) { clearFlags( s ); }
		if ( op == ${CLOTH_OP_ANCHOR_INTEGRATED}u && pin != 1u ) { anchor( s ); }
		if ( op == ${CLOTH_OP_FIRST}u ) { anchor( s ); }
		if ( op == ${CLOTH_OP_RESTART}u ) { reset( s ); }
		if ( op == ${CLOTH_OP_STEP}u && pin != 0u ) { anchor( s ); }
		if ( op == ${OP_REANCHOR}u && pin != 0u ) { reanchor( s ); }
	}
}

@compute @workgroup_size( ${WORKGROUP} )
fn main( @builtin( local_invocation_index ) lid: u32 ) {
	if ( lid == 0u ) {
		sharedOp = params[${PARAM_OP}u];
		sharedSteps = params[${PARAM_STEPS}u];
	}
	let op = workgroupUniformLoad( &sharedOp );
	let steps = workgroupUniformLoad( &sharedSteps );
	let solving = ( op & ${CLOTH_OP_FIRST | CLOTH_OP_RESTART | CLOTH_OP_STEP}u ) != 0u;
	for ( var bit = ${CLOTH_OP_CLEAR_MOVED}u; bit <= ${CLOTH_OP_ANCHOR_INTEGRATED}u; bit <<= 1u ) {
		if ( ( op & bit ) != 0u ) { eachSlot( lid, bit ); }
		workgroupBarrier();
	}
	if ( !solving ) {
		return;
	}
	if ( ( op & ${CLOTH_OP_FIRST}u ) != 0u ) { eachSlot( lid, ${CLOTH_OP_FIRST}u ); }
	workgroupBarrier();
	if ( ( op & ${CLOTH_OP_FIRST | CLOTH_OP_RESTART}u ) != 0u ) { eachSlot( lid, ${CLOTH_OP_RESTART}u ); }
	workgroupBarrier();
	if ( ( op & ${CLOTH_OP_RESTART | CLOTH_OP_STEP}u ) != 0u ) { eachSlot( lid, ${CLOTH_OP_STEP}u ); }
	workgroupBarrier();
	eachSlot( lid, ${OP_REANCHOR}u );
	workgroupBarrier();
	let integrated = plan[${CLOTH_PLAN_INTEGRATED}u];
	for ( var stepIndex = 0u; stepIndex < steps; stepIndex++ ) {
		for ( var k = lid; k < integrated; k += ${WORKGROUP}u ) { integrate( k, stepIndex ); }
		workgroupBarrier();
		if ( lid == 0u ) { constrainAll(); }
		workgroupBarrier();
	}
	let started = ( op & ${CLOTH_OP_FIRST | CLOTH_OP_RESTART}u ) != 0u;
	let slots = plan[${CLOTH_PLAN_SLOTS}u];
	for ( var s = lid; s < slots; s += ${WORKGROUP}u ) { publish( s, started ); }
}`;

/*
================
ClothState

One cloth draw's GPU state, its plan's copy, its command buffer and the
bind group over the draw's buffers it was made for.
================
*/
type ClothState = {
	plan: ClothGpuPlan;
	planBuffer: GPUBuffer;
	state: GPUBuffer;
	params: GPUBuffer;
	paramWords: Uint32Array;
	paramFloats: Float32Array;
	binding: GPUBindGroup | undefined;
	// What binding was made over: the skin buffer and the bones' and
	// instances' bindings. A binding, not its buffer: an instance table
	// that grows may get a range of the same slab (buffer-slabs.ts), and
	// the old range's bytes go to another draw.
	bound: readonly (GPUBuffer | GPUBufferBinding | undefined)[];
};

/*
================
createClothPass
================
*/
export function createClothPass( device: GPUDevice, registry: DrawRegistry, retire: Retire = destroyNow ) {
	const compute = SHADER_STAGE_COMPUTE;
	const storage = ( binding: number, type: GPUBufferBindingType ) => ({
		binding,
		visibility: compute,
		buffer: { type }
	});
	let layout: GPUBindGroupLayout | undefined, pipeline: GPUComputePipeline | undefined;
	let failure: string | null = null;
	const states = new Map<GeometryDraw, ClothState>();
	const queued: GeometryDraw[] = [];
	let dispatches = 0;

	/*
	================
	build

	The pass's layout and pipeline, started on its first use, as the
	other compute passes do: a scene that never asks compiles nothing.
	================
	*/
	function build() {
		if ( layout ) return;
		layout = device.createBindGroupLayout( {
			label: "cloth-solver",
			entries: [
				storage( BIND_PLAN, "read-only-storage" ),
				storage( BIND_STATE, "storage" ),
				storage( BIND_PARAMS, "read-only-storage" ),
				storage( BIND_SKIN, "storage" ),
				storage( BIND_BONES, "read-only-storage" ),
				storage( BIND_INSTANCES, "read-only-storage" )
			]
		} );
		device.createComputePipelineAsync( {
			label: "cloth-solver",
			layout: device.createPipelineLayout( { label: "cloth-solver", bindGroupLayouts: [ layout ] } ),
			compute: { module: device.createShaderModule( { label: "cloth-solver", code: clothShader } ) }
		} ).then( value => {
			pipeline = value;
		} ).catch( error => {
			failure = String( error );
		} );
	}

	/*
	================
	createState
	================
	*/
	function createState( plan: ClothGpuPlan ): ClothState {
		const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
		const planBuffer = device.createBuffer( { label: "cloth-plan", size: plan.words.byteLength, usage } );
		device.queue.writeBuffer( planBuffer, 0, plan.words.buffer, plan.words.byteOffset, plan.words.byteLength );
		const slots = Math.max( 1, plan.slots.length );
		const state = device.createBuffer( { label: "cloth-state", size: slots * STATE_FLOATS * WORD_BYTES, usage } );
		const gustWords = Math.ceil( plan.integrated / GUST_BITS );
		const paramWords = new Uint32Array( PARAM_HEADER + Math.max( 1, gustWords * CLOTH_MAX_STEPS ) );
		const params = device.createBuffer( { label: "cloth-command", size: paramWords.byteLength, usage } );
		const paramFloats = new Float32Array( paramWords.buffer );
		return { plan, planBuffer, state, params, paramWords, paramFloats, binding: undefined, bound: [] };
	}

	/*
	================
	release
	================
	*/
	function release( cloth: ClothState ) {
		retire( cloth.planBuffer );
		retire( cloth.state );
		retire( cloth.params );
	}

	/*
	================
	bindingOf

	cloth's bind group over draw's current skin, palette and instances;
	made again when one of them changed (instance growth, a new palette).
	================
	*/
	function bindingOf( cloth: ClothState, draw: GeometryDraw ): GPUBindGroup | undefined {
		if ( !layout ) return undefined;
		const meta = registry.metadata.get( draw );
		if ( !meta || !meta.clothBase ) return undefined;
		const bones = meta.drawn.bones, instances = meta.drawn.instances;
		const bound = cloth.bound;
		const same = bound[0] === meta.skin && bound[1] === bones && bound[2] === instances;
		if ( cloth.binding && same ) return cloth.binding;
		cloth.bound = [ meta.skin, bones, instances ];
		cloth.binding = device.createBindGroup( {
			label: "cloth-solver",
			layout,
			entries: [
				{ binding: BIND_PLAN, resource: { buffer: cloth.planBuffer } },
				{ binding: BIND_STATE, resource: { buffer: cloth.state } },
				{ binding: BIND_PARAMS, resource: { buffer: cloth.params } },
				{ binding: BIND_SKIN, resource: { buffer: meta.skin } },
				{ binding: BIND_BONES, resource: bones },
				{ binding: BIND_INSTANCES, resource: instances }
			]
		} );
		return cloth.binding;
	}

	/*
	================
	writeCommand

	command into cloth's command buffer; streamStart is the draw's first
	stream entry.
	================
	*/
	function writeCommand( cloth: ClothState, command: ClothCommand, streamStart: number ) {
		const words = cloth.paramWords;
		words[PARAM_OP] = command.op;
		words[PARAM_STEPS] = command.steps;
		words[PARAM_GUST_WORDS] = command.gustWords;
		words[PARAM_STREAM] = streamStart;
		for ( let n = 0; n < WIND_FLOATS; n++ ) cloth.paramFloats[PARAM_WIND + n] = command.wind[n]!;
		const gusts = command.gustWords * command.steps;
		for ( let n = 0; n < gusts; n++ ) words[PARAM_HEADER + n] = command.gusts[n]!;
		const bytes = (PARAM_HEADER + gusts) * WORD_BYTES;
		device.queue.writeBuffer( cloth.params, 0, words.buffer, 0, bytes );
	}

	return {
		/*
		================
		available

		Whether the solver runs on the GPU: its pipeline is built.
		================
		*/
		available(): boolean {
			build();
			return !!pipeline;
		},
		/*
		================
		queue

		draw's command for this frame, on plan's state (made on first use,
		or anew for another plan). False when draw is not a live cloth draw.
		================
		*/
		queue( draw: GeometryDraw, plan: ClothGpuPlan, command: ClothCommand ): boolean {
			const meta = registry.metadata.get( draw );
			if ( !pipeline || !meta || !meta.clothBase ) return false;
			let cloth = states.get( draw );
			if ( cloth && cloth.plan !== plan ) release( cloth );
			if ( !cloth || cloth.plan !== plan ) states.set( draw, cloth = createState( plan ) );
			writeCommand( cloth, command, STREAM_START * meta.clothBase );
			queued.push( draw );
			return true;
		},
		/*
		================
		encode

		Every queued cloth, one workgroup each, after the skeletal pass wrote
		this frame's palettes.
		================
		*/
		encode( encoder: GPUCommandEncoder, timing?: GpuTimingFrame ) {
			if ( !pipeline || !queued.length ) return;
			const pass = encoder.beginComputePass( {
				label: "cloth-solver",
				timestampWrites: timing?.pass( "cloth-solver" )
			} );
			pass.setPipeline( pipeline );
			for ( const draw of queued ) {
				const cloth = states.get( draw ), binding = cloth && bindingOf( cloth, draw );
				if ( !binding ) continue;
				pass.setBindGroup( 0, binding );
				pass.dispatchWorkgroups( 1 );
				dispatches++;
			}
			pass.end();
			queued.length = 0;
		},
		/*
		================
		forget

		draw was released: its state goes.
		================
		*/
		forget( draw: GeometryDraw ) {
			const cloth = states.get( draw );
			if ( !cloth ) return;
			release( cloth );
			states.delete( draw );
		},
		stats: () => ({ ready: !!pipeline, failure, cloths: states.size, dispatches }),
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const cloth of states.values() ) release( cloth );
			states.clear();
			queued.length = 0;
		}
	};
}

export type ClothPass = ReturnType<typeof createClothPass>;
