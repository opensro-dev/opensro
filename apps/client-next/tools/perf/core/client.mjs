/*
===========================================================================

client.mjs - the dev client under measurement: boot, settle and close

Resets the scratch character to a fixture, boots it into the dev client in
an uncapped browser (no vsync, no frame-rate limit) with the frame probe
(frame-probe.mjs) and, on request, the WebGPU command counters
(gpu-counters.mjs), revives it, and waits for the world's streaming to go
quiet. Measuring a window is frame-measure.mjs's, captures captures.mjs's.

===========================================================================
*/
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { assertCharacterAllowed } from "../../../../../scripts/lib/probeCharacter.mjs";
import { resetMissionMovementFixture } from "../../../../../scripts/lib/missionMovementFixture.mjs";
import { defaultVideoOptions, frameLimits } from "../../../src/engine/foundation/rendering/video-options.ts";
import { bootPlayableSession } from "../../../tests/browser/helpers/playable-session.mjs";
import { instrument } from "./frame-probe.mjs";
import { countGpuCommands } from "./gpu-counters.mjs";
import { revive } from "./revive.mjs";

export const CHARACTER = assertCharacterAllowed( process.env.SRO_PROBE_CHARACTER ?? "asd2", {
	context: "frame benchmark"
} );
const MS_PER_SECOND = 1000;
const VIEWPORT = { width: 1600, height: 900 };
// The fixture reset's limit.
const FIXTURE_TIMEOUT_MS = 60000;
// The world settles once its streaming is idle (no pending groups or
// textures) for SETTLE_QUIET_MS, polled every SETTLE_POLL_MS; SETTLE_MS,
// the fixed wait this replaced, is the limit.
const SETTLE_MS = 8000, SETTLE_QUIET_MS = 1000, SETTLE_POLL_MS = 100;
// V8 keeps per-line source positions for optimized code only with this flag;
// without it a CPU profile charges an optimized function's ticks to its first
// line. It changes code generation, so it is for profiling runs, not timing.
export const DETAILED_LINE_INFO = "--js-flags=--detailed-line-info";
// The client's own stores, read at boot: the video options
// (video-options.ts) and the Experimental rows (experimental-options.ts
// EXPERIMENTAL_STORAGE_KEY).
export const VIDEO_OPTIONS_KEY = "sro:v1150:video-options:1";
export const EXPERIMENTAL_KEY = "sro:v1150:experimental-options:5";
// A video options record's shadow detail slot.
const SHADOW_DETAIL_SLOT = 1;
// The page query that turns the renderer's GPU pass timestamps on.
const GPU_TIMING_QUERY = "?gpu-timing=1";
// The Option window: scrolls that reach the video list's end, and the
// frame limit combo's row.
const OPTION_SCROLL_STEPS = 10;
const FRAME_LIMIT_ROW = -3;

/*
================
benchVideoOptions

The video options a run boots with: the caller's, else the defaults at
frameLimit with every record's shadow detail at shadowDetail.
================
*/
export function benchVideoOptions( { videoOptions, frameLimit, shadowDetail } ) {
	if ( videoOptions ) return videoOptions;
	const defaults = defaultVideoOptions();
	const shadowed = row => row.map( ( value, slot ) => slot === SHADOW_DETAIL_SLOT ? shadowDetail : value );
	return { ...defaults, frameLimit, records: defaults.records.map( shadowed ) };
}

/*
================
storeAtBoot

key holds value in the page's localStorage before its scripts run.
================
*/
export function storeAtBoot( page, key, value ) {
	return page.addInitScript( ( { key, value } ) => localStorage.setItem( key, JSON.stringify( value ) ), {
		key,
		value
	} );
}

/*
================
prepareSession

The page's start-up state: video options, Experimental rows a bench sets
(every other row keeps its default), the frame probe and, with counts, the
command counters after it.
================
*/
async function prepareSession( page, options ) {
	await storeAtBoot( page, VIDEO_OPTIONS_KEY, benchVideoOptions( options ) );
	if ( options.experimental ) await storeAtBoot( page, EXPERIMENTAL_KEY, options.experimental );
	await page.addInitScript( instrument, { spans: options.spans } );
	if ( options.counts ) await page.addInitScript( countGpuCommands, {} );
}

/*
================
bootEvidence

What the page showed when the boot failed.
================
*/
function bootEvidence( page ) {
	return page.evaluate( () => ({
		status: document.querySelector( "output" )?.textContent,
		session: globalThis.__playableRuntime?.sessionState()?.phase
	}) ).catch( () => null );
}

/*
================
enterWorld

Logs in, enters the world, revives and settles; phases marks each step.
================
*/
async function enterWorld( page, options, phases ) {
	const search = options.gpuTiming ? GPU_TIMING_QUERY : "";
	await bootPlayableSession( page, CHARACTER, options.beforeLogin, { search } );
	phases.mark( "session" );
	await page.evaluate( () => globalThis.__benchRuntime = globalThis.__playableRuntime );
	await page.setViewportSize( VIEWPORT );
	await revive( page );
	phases.mark( "revive" );
	await settleWorld( page );
	phases.mark( "settle" );
	console.log( `  client ready: ${phases.report()}` );
}

/*
================
throttleCpu
================
*/
async function throttleCpu( page, rate ) {
	const cdp = await page.context().newCDPSession( page );
	await cdp.send( "Emulation.setCPUThrottlingRate", { rate } );
}

/*
================
openClient

Resets the scratch character to fixture, boots the client at 1600x900,
revives the character if it died and lets the world settle. Returns the
browser and page; close the browser when done. counts adds the WebGPU
command counters and spans the probe's stage marks. lineInfo launches V8
with detailed line positions, for CPU profiles that attribute time to
source lines. gpuTiming opens the page with the renderer's GPU pass
timestamps on.
================
*/
export async function openClient(
	fixture,
	{
		counts = false,
		spans = false,
		uncapped = true,
		cpuRate = 1,
		frameLimit = 0,
		shadowDetail = 0,
		videoOptions = undefined,
		headed = false,
		backgroundThrottling = false,
		beforeLogin = undefined,
		lineInfo = false,
		gpuTiming = false,
		experimental = undefined
	} = {}
) {
	process.env.SRO_PROBE_UNLOCK_FPS = uncapped ? "1" : "0";
	const phases = createPhaseClock();
	await resetMissionMovementFixture( { characterName: CHARACTER, fixture, timeoutMs: FIXTURE_TIMEOUT_MS } );
	phases.mark( "fixture" );
	const extraBrowserArgs = lineInfo ? [ DETAILED_LINE_INFO ] : [];
	const { browser, page } = await launchProbeBrowser( { headed, backgroundThrottling, extraBrowserArgs } );
	phases.mark( "browser" );
	try {
		await prepareSession( page, { counts, spans, frameLimit, shadowDetail, videoOptions, experimental } );
		await enterWorld( page, { beforeLogin, gpuTiming }, phases );
		if ( cpuRate !== 1 ) await throttleCpu( page, cpuRate );
	} catch ( error ) {
		console.error( "Client boot evidence:", await bootEvidence( page ) );
		await browser.close();
		throw error;
	}
	return { browser, page };
}

/*
================
settleWorld

Waits until the world's streaming has been idle for SETTLE_QUIET_MS, at
most SETTLE_MS: the load tail must not run into the first timed window,
but a world that is already in place needs no fixed eight seconds (most
of a short run's startup). The page polls on a timer, as a hidden tab
must still be observed.
================
*/
async function settleWorld( page ) {
	await page.waitForFunction(
		( { quietMs } ) => {
			const stats = globalThis.__benchRuntime.worldStats?.();
			const idle = !!stats && stats.pendingGroups === 0 && stats.pendingTextures === 0;
			const now = performance.now();
			if ( !idle ) globalThis.__benchIdleSince = undefined;
			else globalThis.__benchIdleSince ??= now;
			return idle && now - globalThis.__benchIdleSince >= quietMs;
		},
		{ quietMs: SETTLE_QUIET_MS },
		{ timeout: SETTLE_MS, polling: SETTLE_POLL_MS }
	).catch( error => {
		if ( error?.name !== "TimeoutError" ) throw error;
	} );
}

/*
================
createPhaseClock

Times the client's startup phases (mark( name ) closes the phase since the
last mark), so a slow start names its phase: "12.3 s (fixture 0.2,
browser 0.9, ...)".
================
*/
function createPhaseClock() {
	const started = performance.now(), spans = [];
	let last = started;
	return {
		mark: name => {
			const now = performance.now();
			spans.push( `${name} ${((now - last) / MS_PER_SECOND).toFixed( 1 )}` );
			last = now;
		},
		report: () => `${((last - started) / MS_PER_SECOND).toFixed( 1 )} s (${spans.join( ", " )})`
	};
}

/*
================
closeClient
================
*/
export async function closeClient( { browser, page } ) {
	await page.evaluate( () => globalThis.__benchRuntime?.session( { kind: "logout" } ) ).catch( () => {} );
	await browser.close();
}

/*
================
selectFrameLimit

Use the real option draft and Apply path; leave the window open for
inspection.
================
*/
export async function selectFrameLimit( page, limit ) {
	const index = frameLimits().indexOf( limit );
	if ( index < 0 ) throw Error( `Unsupported frame limit ${limit}` );
	await page.keyboard.press( "Escape" );
	await page.locator( '[data-ui-id="open-window:Option"]' ).click();
	for ( let i = 0; i < OPTION_SCROLL_STEPS; i++ ) await page.locator( '[data-ui-id="option-video-down"]' ).click();
	await page.locator( `[data-ui-id="option-video-combo:${FRAME_LIMIT_ROW}"]` ).click();
	await page.locator( `[data-ui-id="option-video-choice:${FRAME_LIMIT_ROW}:${index}"]` ).click();
	await page.locator( '[data-ui-id="option-apply"]' ).click();
}
