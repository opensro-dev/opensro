/*
===========================================================================

particle-graph-pages.ts - the particle graph state pages

Every particle graph instance's state lives in a state page, one storage
binding of instance ranges taken from a grow-only span allocator
(spans.ts). A page also carries the frame's work on its instances, its
steps and its ribbon rows, because each page is one dispatch of each pass
(particle-graph-steps.ts, particle-graph-ribbons.ts). The particle
presentation pass reads an instance's records where its steps write them,
binding a page by index (stateBuffer). A released instance's range is
reused only after the frame that released it has submitted (settle).

===========================================================================
*/
import { type ParticleGraphImage, ST_INDEX } from "@/engine/foundation/animation/particle-graph-image";
import type { SocketChannel } from "../internal/gpu-contract";
import { STEPS_HEADER } from "./particle-graph-shader";
import { RIBBON_HEADER } from "./particle-ribbon-shader";
import { type KeptBinding, STORAGE_COPY, USAGE_COPY_SRC, USAGE_STORAGE, WORD_BYTES } from "./particle-graph-gpu";
import { newSpans, settleSpans, takeSpan, type Spans } from "./spans";

// The largest state page, in words.
const STATE_PAGE_WORDS = 16 << 20;
// Start at 4 MiB. Double for sustained demand so busy scenes still
// batch, and always fit an individual graph up to the device limit.
const INITIAL_PAGE_WORDS = 1 << 20;
// Keep spare space across bursts. Only an empty suffix can be retired
// without changing the indices baked into surviving draw bindings.
const IDLE_FRAMES = 600;
// The state binding of a pass with no graph page (staged batches).
const BLANK_STATE_BYTES = 16;
// A page is a copy source too: the presentation's batches copy records out.
const STATE_USAGE = STORAGE_COPY | USAGE_COPY_SRC;
const STATE_LABEL = "particle-graph-states";
const BLANK_LABEL = "particle-graph-states-none";
// An instance with no step this frame.
export const NO_STEP = -1;
// An instance no step has reached yet.
export const NOT_STEPPED = Number.NEGATIVE_INFINITY;

/*
================
StatePage

One storage binding of instance states, its ranges, and this frame's
steps and ribbon rows on its instances.
================
*/
export type StatePage = {
	idleFrames: number;
	readonly buffer: GPUBuffer;
	readonly words: number;
	// Its instance ranges: taken at create, released at release.
	readonly spans: Spans;
	steps: Uint32Array<ArrayBuffer>;
	stepCount: number;
	stepBuffer: GPUBuffer | undefined;
	// The step pass's and the ribbon pass's bind groups over this page.
	stepBinding: KeptBinding | undefined;
	rowBinding: KeptBinding | undefined;
	rows: Uint32Array<ArrayBuffer>;
	rowCount: number;
	rowWords: number;
	rowBuffer: GPUBuffer | undefined;
	// This frame's ribbon descriptors, appended after the rows at encode.
	descriptors: Uint32Array<ArrayBuffer>;
	descriptorWords: number;
	// This frame's steps on a socket job: step index, then job, in pairs,
	// and each pair's socket channel. Every characters pass (the world, the
	// portraits, the dolls) composes its jobs in its own channel, so a job
	// number means nothing without the channel that named it.
	readonly jobs: number[];
	readonly jobChannels: SocketChannel[];
};

/*
================
Instance

One particle graph instance: its state range, its image's plan offset
(NO_PLAN: none), its graph frame slot (particle-graph-frames.ts), all
fixed for its life, this frame's step index in its page (NO_STEP), the
last tick its steps reached (NOT_STEPPED: none yet; the CPU's clock may be
ahead while it catches up, particle-graph-steps.ts MAX_STEP_TICKS), and
whether it is held behind its clock, drawing nothing.
================
*/
export type Instance = {
	readonly page: StatePage;
	readonly offset: number;
	readonly words: number;
	readonly image: ParticleGraphImage;
	readonly plan: number;
	readonly frame: number;
	step: number;
	done: number;
	held: boolean;
};

/*
================
createStatePages

The state pages of a device whose storage bindings hold storageLimit bytes.
================
*/
export function createStatePages( device: GPUDevice, storageLimit: number ) {
	const pageWords = Math.min( STATE_PAGE_WORDS, Math.floor( storageLimit / WORD_BYTES ) );
	const pages: StatePage[] = [];
	// Creation stages an image's initial state here and patches the random
	// cursor in; writeBuffer copies the words as it is called, so one array,
	// grown to the largest state seen, serves every creation instead of a
	// fresh slice of the template per instance (thousands of identical state
	// allocations in the 2026-12-07 heap window).
	let stateUpload = new Uint32Array( 0 );
	let blankState: GPUBuffer | undefined;

	/*
	================
	newPage
	================
	*/
	function newPage( minimum = 0 ): StatePage {
		const last = pages.at( -1 );
		const target = last ? last.words * 2 : INITIAL_PAGE_WORDS;
		const words = Math.min( pageWords, Math.max( minimum, target ) );
		const buffer = device.createBuffer( { label: STATE_LABEL, size: words * WORD_BYTES, usage: STATE_USAGE } );
		const page: StatePage = {
			buffer,
			words,
			idleFrames: 0,
			spans: newSpans(),
			steps: new Uint32Array( STEPS_HEADER ),
			stepCount: 0,
			stepBuffer: undefined,
			stepBinding: undefined,
			rowBinding: undefined,
			rows: new Uint32Array( RIBBON_HEADER ),
			rowCount: 0,
			rowWords: RIBBON_HEADER,
			rowBuffer: undefined,
			descriptors: new Uint32Array( RIBBON_HEADER ),
			descriptorWords: 0,
			jobs: [],
			jobChannels: []
		};
		pages.push( page );
		return page;
	}

	/*
	================
	place

	A page and offset for words of state: the first page with room, else a
	new page.
	================
	*/
	function place( words: number ): [StatePage, number] {
		if ( words > pageWords ) throw Error( "Particle graph state exceeds a storage binding" );
		for ( const page of pages ) {
			const at = takeSpan( page.spans, words, page.words );
			if ( at < 0 ) continue;
			page.idleFrames = 0;
			return [ page, at ];
		}
		const page = newPage( words );
		return [ page, takeSpan( page.spans, words, page.words ) ];
	}

	function destroyPage( page: StatePage ) {
		page.buffer.destroy();
		page.stepBuffer?.destroy();
		page.rowBuffer?.destroy();
	}

	function settlePage( page: StatePage ) {
		settleSpans( page.spans );
		const { top, free } = page.spans;
		const empty = top === 0 || (free.length === 1 && free[0]![0] === 0 && free[0]![1] === top);
		page.idleFrames = empty && !page.stepCount && !page.rowCount ? page.idleFrames + 1 : 0;
	}

	return {
		pages: pages as readonly StatePage[],
		/*
		================
		allocate

		A range of image's state words with its initial state written, its
		random cursor at cursor.
		================
		*/
		allocate( image: ParticleGraphImage, cursor: number ): [StatePage, number] {
			const words = image.state.length, [page, offset] = place( words );
			if ( stateUpload.length < words ) stateUpload = new Uint32Array( words );
			stateUpload.set( image.state );
			stateUpload[ST_INDEX] = cursor;
			device.queue.writeBuffer( page.buffer, offset * WORD_BYTES, stateUpload.subarray( 0, words ) );
			return [ page, offset ];
		},
		/*
		================
		release

		instance's range: a step queued for it this frame still runs on it
		and the presentation pass may still read its records, so it is free
		only once the frame has submitted (settle).
		================
		*/
		release( instance: Instance ) {
			instance.page.spans.released.push( [ instance.offset, instance.words ] );
		},
		/*
		================
		settle

		The previous frame has submitted: the ranges released before it are free.
		================
		*/
		settle() {
			for ( const page of pages ) settlePage( page );
			while ( pages.length && pages.at( -1 )!.idleFrames >= IDLE_FRAMES ) {
				destroyPage( pages.pop()! );
			}
			if ( !pages.length && stateUpload.length ) stateUpload = new Uint32Array( 0 );
		},
		/*
		================
		first

		The first page, made when there is none: the page an empty ribbon row
		is written into.
		================
		*/
		first(): StatePage {
			const page = pages[0] ?? newPage();
			page.idleFrames = 0;
			return page;
		},
		index: ( page: StatePage ): number => pages.indexOf( page ),
		/*
		================
		stateBuffer

		Page index's buffer, which the presentation pass binds read-only; a
		blank one for a page that does not exist.
		================
		*/
		stateBuffer( index: number ): GPUBuffer {
			const held = pages[index]?.buffer;
			if ( held ) return held;
			blankState ??= device.createBuffer( { label: BLANK_LABEL, size: BLANK_STATE_BYTES, usage: USAGE_STORAGE } );
			return blankState;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			for ( const page of pages ) destroyPage( page );
			pages.length = 0;
			blankState?.destroy();
		}
	};
}

export type StatePages = ReturnType<typeof createStatePages>;
