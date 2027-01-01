/*
===========================================================================

device-start.ts - where a GPU device's start stands, and when it has stalled

A device starts in three legs, each a promise the browser owes the page:
the adapter (navigator.gpu.requestAdapter), the device
(adapter.requestDevice), and the pipelines every resource owner compiles
before the first frame. A rejection or a device loss fails the start and
the renderer recovers or reports it. A promise that never settles does
neither: the session ran on with the world drawn black and nothing said
(#5174).

Two reports of that black world (2026-12-01) carried the adapter's
features and limits and not one GPU buffer, so the start had stopped
between the adapter and the device; and the reports could not say more,
because they held no word of the renderer's own state. This module names
the leg a start has reached, bounds each leg, words the failure of a
start that outlived its bound, and shapes the state a bug report carries
from now on.

A device that is lost and replaced blacks the picture out while the game
and its sound run on, and only a recovery that gave up was ever filed. A
player who reloads first files a bug report from a fresh page, which knows
nothing of the loss (thread 1587452571029868675). The start watch therefore
keeps each replacement as a non-fatal report for the Agent.

===========================================================================
*/
import type { Degradation } from "@/engine/contracts/network";
import type { GpuFacts } from "@/engine/foundation/rendering/gpu-facts";

// The report a replaced device files. The session sends one per code, so a
// device lost again and again is one report, never a flood.
const DEVICE_REPLACED_CODE = "gpu-device-replaced";
// The report of a request answered after its start was given up: it tells a
// slow GPU process from one that never answers.
const LATE_ANSWER_CODE = "gpu-answer-late";
// The placeholder for what the browser or the failed start did not say.
const UNKNOWN_FIELD = "-";

// The legs of a device start, in the order a start takes them; the first
// is where a start stands while nothing has answered yet.
export const DEVICE_START_STAGES = [ "adapter", "device", "pipelines" ] as const;
export type DeviceStartStage = typeof DEVICE_START_STAGES[number];

// The phases of a device owner (contracts/runtime.ts RuntimePhase), as the
// shared bug report may name them.
export const DEVICE_PHASES = [ "starting", "running", "failed", "disposed" ] as const;

// How long a start may stand in each leg, counted from the first frame that
// saw it there, before it is stuck rather than slow. Counted from the start's
// own beginning, a slow adapter used up the device's time too: three starts
// whose adapter had come were given up at twenty seconds (2026-12-31). The two
// requests are the browser asking its GPU process, answered in milliseconds:
// twenty seconds is far past any healthy answer, and it is the leg the #5174
// reports stopped in. No report shows a pipeline build that hung, and a first
// build on a slow GPU compiles every shader cold, so that leg gets a bound
// only so that a build which never ends still ends loudly: two minutes,
// an inference, to be corrected from the start ages bug reports now carry.
const START_STALL_MS = {
	adapter: 20000,
	device: 20000,
	pipelines: 120000
} as const;

// How many stalled starts in a row are replaced before the failure is
// final. A replacement asks the browser for a fresh adapter and device,
// which answers a GPU process that came back; a machine where two more
// requests also go unanswered gets the failure within a minute instead of
// minutes of black (an inference: the reports cannot say whether a
// replacement helps, and the renderer state they now carry will).
const STALLED_STARTS_REPLACED = 2;

// What a start stalled in each leg was waiting on, for the failure a
// player and a bug report read.
const STALLED_WAITING_ON = {
	adapter: "the browser never answered the request for a GPU adapter",
	device: "the browser never answered the request for a GPU device",
	pipelines: "the GPU pipeline build never finished"
} as const;

// How a start that stalled for good is named, for isStartStall.
const START_STALLED = "Renderer start stalled: ";

/*
================
PictureOptions

The options that change which passes and targets a frame draws with, on
or off. An effect that draws wrongly on one graphics chip often does so
only with one of them. lowerInputDelay holds frames back for the GPU.
================
*/
export interface PictureOptions {
	readonly bloom: boolean;
	readonly floatBloom: boolean;
	readonly hdrToneMap: boolean;
	readonly msaa: boolean;
	readonly sceneFxaa: boolean;
	readonly sunShadow: boolean;
	readonly ambientOcclusion: boolean;
	readonly lowerInputDelay: boolean;
}

/*
================
pictureOptions

The named options only: a setting added later never joins a report unseen.
================
*/
export function pictureOptions( bloom: boolean, video: Omit<PictureOptions, "bloom"> ): PictureOptions {
	return {
		bloom,
		floatBloom: video.floatBloom,
		hdrToneMap: video.hdrToneMap,
		msaa: video.msaa,
		sceneFxaa: video.sceneFxaa,
		sunShadow: video.sunShadow,
		ambientOcclusion: video.ambientOcclusion,
		lowerInputDelay: video.lowerInputDelay
	};
}

/*
================
RendererStartState

The renderer's own state as a bug report carries it: the current device
owner's phase (its own, "failed" even while a replacement is still due),
the leg its start reached or failed in, how many devices this page has
started (1 until a loss or a stall replaced one), and the current one's
age. Enumerations and numbers only: the shared report takes no free text
(bug-report/archive.ts), and these four tell a request that never
answered (starting, old) from one that keeps being refused (failed, or
many young devices) and from a loss mid-session (more than one device).
================
*/
export interface RendererStartState extends Partial<PictureOptions> {
	readonly devicePhase: typeof DEVICE_PHASES[number];
	readonly startStage: DeviceStartStage;
	readonly devicesStarted: number;
	readonly deviceAgeMs: number;
	// Last encoded scene on this device, with its picture options. The HUD
	// canvas can be much larger.
	readonly sceneWidth?: number;
	readonly sceneHeight?: number;
	readonly sceneScalePercent?: number;
}

/*
================
ReplacedDevice

What the renderer knows about the device it is about to replace.
================
*/
export interface ReplacedDevice {
	readonly error: string | null;
	readonly stage: DeviceStartStage;
	readonly facts: Pick<GpuFacts, "vendor" | "architecture" | "software"> | null;
	// Whether a frame with the scene was recorded and submitted on it.
	readonly drew: boolean;
	// The bind groups it still held. A few thousand is a full scene; far
	// more means this page used up the driver's descriptors, and a normal
	// count that something outside it did.
	readonly bindGroups?: number | undefined;
	// Whether it drew without indirect draws because of a device before it.
	readonly directDraws?: boolean;
}

/*
================
replacementReport

The short facts come first: the Agent keeps a bounded message, and a
driver's error text can be long.
================
*/
function replacementReport( lost: ReplacedDevice, ageMs: number ): Degradation {
	const adapter = `${lost.facts?.vendor || UNKNOWN_FIELD}/${lost.facts?.architecture || UNKNOWN_FIELD}`;
	return {
		code: DEVICE_REPLACED_CODE,
		message: `adapter=${adapter} software=${
			lost.facts?.software === true
		} drew=${lost.drew} ageMs=${ageMs} stage=${lost.stage} direct=${lost.directDraws === true} bindGroups=${
			lost.bindGroups ?? UNKNOWN_FIELD
		} error=${lost.error ?? UNKNOWN_FIELD}`
	};
}

/*
================
createStartWatch

The clock of the renderer's device starts: when the current device owner
was created, how many this page has started, and how many starts in a
row have stalled. The renderer tells it of each replacement and of each
running frame, and asks it on frames where the device is still starting.
================
*/
export function createStartWatch( createdAtMs: number ) {
	let startedAtMs = createdAtMs, devicesStarted = 1, stalledInARow = 0;
	// The leg the newest start stands in, and since when.
	let leg: DeviceStartStage = DEVICE_START_STAGES[0], legAtMs = createdAtMs;
	// The first replacement, and the first late answer, nobody has taken yet.
	let report: Degradation | null = null, late: Degradation | null = null;
	return {
		/*
		================
		replaced

		A fresh device owner took over, for a loss or a stall.
		================
		*/
		replaced( nowMs: number, lost: ReplacedDevice ) {
			report ??= replacementReport( lost, Math.round( nowMs - startedAtMs ) );
			startedAtMs = legAtMs = nowMs;
			leg = DEVICE_START_STAGES[0];
			devicesStarted += 1;
		},
		/*
		================
		answeredLate

		The browser answered a request of a start already given up, this
		long after that start began. found is false for "no adapter", which
		a GPU process that went away answers with.
		================
		*/
		answeredLate( stage: DeviceStartStage, ageMs: number, found: boolean ) {
			late ??= { code: LATE_ANSWER_CODE, message: `stage=${stage} ageMs=${Math.round( ageMs )} found=${found}` };
		},
		/*
		================
		running

		A device that reaches a frame ends the run of stalls.
		================
		*/
		running() {
			stalledInARow = 0;
		},
		/*
		================
		takeDegradations

		The reports still waiting, each handed out once.
		================
		*/
		takeDegradations(): Degradation[] {
			const taken = [ report, late ].filter( waiting => waiting !== null );
			report = late = null;
			return taken;
		},
		/*
		================
		stalled

		Whether a start still standing in this leg has outlived the
		leg's bound (START_STALL_MS above). Asked on every frame of a
		start, so a new leg is seen as it begins.
		================
		*/
		stalled( stage: DeviceStartStage, nowMs: number ) {
			if ( stage !== leg ) {
				leg = stage;
				legAtMs = nowMs;
			}
			return nowMs - legAtMs >= START_STALL_MS[stage];
		},
		/*
		================
		replaceStalled

		Count the stall just found; true while it may still be answered
		with a replacement (STALLED_STARTS_REPLACED above).
		================
		*/
		replaceStalled() {
			stalledInARow += 1;
			return stalledInARow <= STALLED_STARTS_REPLACED;
		},
		devicesStarted: () => devicesStarted,
		ageMs: ( nowMs: number ) => Math.round( nowMs - startedAtMs )
	};
}

/*
================
startStallError

The failure of a start that outlived its bound with the recovery budget
spent, naming the leg it never left.
================
*/
export function startStallError( stage: DeviceStartStage ): Error {
	return new Error( START_STALLED + STALLED_WAITING_ON[stage] );
}

/*
================
isStartStall

Whether a renderer error is startStallError's.
================
*/
export function isStartStall( error: unknown ): boolean {
	return String( error ).includes( START_STALLED );
}
