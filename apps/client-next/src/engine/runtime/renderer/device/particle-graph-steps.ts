/*
===========================================================================

particle-graph-steps.ts - the particle graph step pass

One invocation per instance the CPU stepped this frame
(particle-graph-shader.ts), ticking it to its target at 20 Hz, writing its
records and ribbon tick frames into its state, and its holder follow into
its graph frame. The CPU publishes a step a frame: the clock, the holder
transform and a region shift. A step whose holder is a GPU socket job
takes the job's world as this frame's socket pass composed it, copied over
the CPU's transform before the steps run (copyHolders); the CPU's stays
only for a job the pass did not compose. Each state page's steps are one
dispatch.

===========================================================================
*/
import type { GpuTimingFrame, ParticleGraphStep } from "../internal/gpu-contract";
import type { Retire } from "./retirement";
import {
	NEVER_STOPS,
	STEP_FRAME,
	STEP_FROM,
	STEP_KEEP,
	STEP_PLAN,
	STEP_SCALE,
	STEP_SHIFT_X,
	STEP_SHIFT_Z,
	STEP_START,
	STEP_STATE,
	STEP_STOP,
	STEP_TARGET,
	STEP_TRANSFORM,
	STEP_WORDS,
	STEPS_HEADER
} from "./particle-graph-shader";
import {
	dispatchGroups,
	floatBits,
	grownWords,
	MATRIX_FLOATS,
	uploadWords,
	WORD_BYTES,
	wordFloat
} from "./particle-graph-gpu";
import { type Instance, NO_STEP, type StatePage } from "./particle-graph-pages";

// A step whose holder is no socket job.
const NO_JOB = -1;
// The scale's axes.
const AXES = 3;
// A page's socket jobs are pairs: the step index, then the job.
const JOB_PAIR = 2;
// The step buffers' and pass's label.
const STEP_LABEL = "particle-graph";

/*
================
StepBindings

What a frame's step pass binds: the plan store, the random table and the
graph frames, the step pipeline, and the pages whose steps it runs.
================
*/
export type StepBindings = {
	readonly pages: readonly StatePage[];
	readonly plans: GPUBuffer;
	readonly table: GPUBuffer;
	readonly frames: GPUBuffer;
	readonly pipeline: GPUComputePipeline;
};

/*
================
stepAt

The word a page's step index starts at.
================
*/
function stepAt( index: number ): number {
	return STEPS_HEADER + index * STEP_WORDS;
}

/*
================
writeStep

step's words at its instance's step in its page.
================
*/
function writeStep( instance: Instance, step: ParticleGraphStep ) {
	const at = stepAt( instance.step ), words = instance.page.steps;
	words[at + STEP_PLAN] = instance.plan;
	words[at + STEP_STATE] = instance.offset;
	words[at + STEP_TARGET] = step.target | 0;
	words[at + STEP_START] = step.start | 0;
	words[at + STEP_STOP] = floatBits( Number.isFinite( step.stop ) ? step.stop : NEVER_STOPS );
	words[at + STEP_KEEP] = step.keepRoots ? 1 : 0;
	for ( let i = 0; i < AXES; i++ ) words[at + STEP_SCALE + i] = floatBits( step.scale[i]! );
	for ( let i = 0; i < MATRIX_FLOATS; i++ ) words[at + STEP_TRANSFORM + i] = floatBits( step.transform[i]! );
	words[at + STEP_FRAME] = instance.frame;
}

/*
================
openStep

instance's first step this frame: a new step index in its page, its
ticks from step's last and no shift yet.
================
*/
function openStep( instance: Instance, step: ParticleGraphStep ) {
	const page = instance.page;
	instance.step = page.stepCount++;
	page.steps = grownWords( page.steps, stepAt( page.stepCount ) );
	const at = stepAt( instance.step );
	page.steps[at + STEP_FROM] = step.last | 0;
	page.steps[at + STEP_SHIFT_X] = floatBits( 0 );
	page.steps[at + STEP_SHIFT_Z] = floatBits( 0 );
}

/*
================
copyHolders

page's steps on a socket job take its world as the job's own channel
composed it, over the CPU's transform (the queue's write of the steps
lands before the frame's commands); a job the pass did not compose keeps
the CPU's. One shared channel was wrong: the portrait's pass queued its
steps after the world's, and the world's weapon glows took the portrait's
job worlds, drawing far from the sword.
================
*/
function copyHolders( encoder: GPUCommandEncoder, page: StatePage ) {
	const jobs = page.jobs;
	for ( let n = 0; n < jobs.length; n += JOB_PAIR ) {
		const offset = (stepAt( jobs[n]! ) + STEP_TRANSFORM) * WORD_BYTES;
		page.jobChannels[n / JOB_PAIR]!.copyWorld?.( encoder, jobs[n + 1]!, page.stepBuffer!, offset );
	}
	page.jobs.length = 0;
	page.jobChannels.length = 0;
}

/*
================
createGraphSteps
================
*/
export function createGraphSteps( device: GPUDevice, retire: Retire ) {
	// The instances stepped this frame, whose step index the encode clears.
	const stepped: Instance[] = [];

	/*
	================
	uploadSteps

	page's steps up and its socket holders copied; whether it has steps.
	================
	*/
	function uploadSteps( encoder: GPUCommandEncoder, page: StatePage ): boolean {
		if ( page.stepCount === 0 ) return false;
		page.steps[0] = page.stepCount;
		page.stepBuffer = uploadWords(
			device,
			retire,
			page.stepBuffer,
			page.steps,
			stepAt( page.stepCount ),
			STEP_LABEL
		);
		copyHolders( encoder, page );
		return true;
	}

	/*
	================
	encodeSteps

	Every page's steps: their holders, then one dispatch a page, which
	writes the graph frames' follows after the frames' upload.
	================
	*/
	function encodeSteps( encoder: GPUCommandEncoder, timing: GpuTimingFrame | undefined, bindings: StepBindings ) {
		let busy = false;
		for ( const page of bindings.pages ) busy = uploadSteps( encoder, page ) || busy;
		if ( !busy ) return;
		const pass = encoder.beginComputePass( { label: STEP_LABEL, timestampWrites: timing?.pass( STEP_LABEL ) } );
		for ( const page of bindings.pages ) {
			if ( page.stepCount === 0 ) continue;
			// One workgroup a step (particle-graph-shader.ts).
			const buffers = [ bindings.plans, page.buffer, page.stepBuffer!, bindings.table, bindings.frames ];
			dispatchGroups( device, pass, bindings.pipeline, buffers, page.stepCount );
			page.stepCount = 0;
		}
		pass.end();
		for ( const instance of stepped ) instance.step = NO_STEP;
		stepped.length = 0;
	}

	return {
		/*
		================
		queue

		instance's step this frame; a second step the same frame extends the
		first: its ticks continue from where the first started, and the
		shifts add.
		================
		*/
		queue( instance: Instance, step: ParticleGraphStep ) {
			if ( instance.step === NO_STEP ) {
				openStep( instance, step );
				stepped.push( instance );
			}
			const page = instance.page, at = stepAt( instance.step ), words = page.steps;
			words[at + STEP_SHIFT_X] = floatBits( wordFloat( words[at + STEP_SHIFT_X]! ) + step.shiftX );
			words[at + STEP_SHIFT_Z] = floatBits( wordFloat( words[at + STEP_SHIFT_Z]! ) + step.shiftZ );
			writeStep( instance, step );
			if ( step.job === NO_JOB || !step.channel ) return;
			page.jobs.push( instance.step, step.job );
			page.jobChannels.push( step.channel );
		},
		encode: encodeSteps
	};
}

export type GraphSteps = ReturnType<typeof createGraphSteps>;
