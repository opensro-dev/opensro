/*
===========================================================================

client.mjs - the dev client under measurement

Boots the scratch character into the dev client in an uncapped browser
(no vsync, no frame-rate limit), installs the frame probe the runtime
reads (src/engine/runtime/frame-probes.ts) and, on request, WebGPU command
counters, and measures frames while a scenario drives input. Captures
(CPU profile, sampled allocation profile, Chrome trace) wrap any span.

===========================================================================
*/
import { mkdir, writeFile } from "node:fs/promises";
import { launchProbeBrowser } from "../../../../../scripts/lib/probeBrowser.mjs";
import { assertCharacterAllowed } from "../../../../../scripts/lib/probeCharacter.mjs";
import {
	startChromeTraceCapture,
	DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES
} from "../../../../../scripts/lib/chromeTraceCapture.mjs";
import { resetMissionMovementFixture } from "../../../../../scripts/lib/missionMovementFixture.mjs";
import { defaultVideoOptions, frameLimits } from "../../../src/engine/foundation/rendering/video-options.ts";
import { bootPlayableSession } from "../../../tests/browser/helpers/playable-session.mjs";
import { cpuFrameStats, poseWorkWindow } from "./frame-budget.mjs";

export const CHARACTER = assertCharacterAllowed( process.env.SRO_PROBE_CHARACTER ?? "asd2", {
	context: "frame benchmark"
} );
const MS_PER_SECOND = 1000;
const VIEWPORT = { width: 1600, height: 900 };
// The world settles once its streaming is idle (no pending groups or
// textures) for SETTLE_QUIET_MS, polled every SETTLE_POLL_MS; SETTLE_MS,
// the fixed wait this replaced, is the limit.
const SETTLE_MS = 8000, SETTLE_QUIET_MS = 1000, SETTLE_POLL_MS = 100;
// Allocation sampling: one sample per 16 KiB allocated on average, keeping
// objects the collectors already freed, so the profile shows churn.
const HEAP_SAMPLING_BYTES = 16384;
// V8 keeps per-line source positions for optimized code only with this flag;
// without it a CPU profile charges an optimized function's ticks to its first
// line. It changes code generation, so it is for profiling runs, not timing.
export const DETAILED_LINE_INFO = "--js-flags=--detailed-line-info";

/*
================
instrument

Page start-up hooks: the frame probe (frame and world time per frame) and,
with counts, wrappers that count WebGPU commands into the current frame.
With spans, the probe also times the runtime's own stage marks (as
"@stage" ms since the previous mark of the same owner) and detail spans
(as "stage" ms and "stage n" spans per frame): where a frame goes, without
a profiler's overhead.
================
*/
export function instrument( { counts, spans, target = globalThis } ) {
	const LONG_FRAME_MS = 50, MAX_LONG_FRAMES = 32, OPENING_WINDOW_MS = 10000;
	const now = () => target.performance.now();
	let frameStart = 0, worldStart = 0, worldEnd = 0, frameMark = 0, renderMark = 0, characterMark = 0;
	let measuring = null, intervalMs;
	let displayed;
	const tally = {}, opened = {};
	const add = ( key, value ) => {
		tally[key] = (tally[key] ?? 0) + value;
	};
	target.__benchRows = [];
	target.__benchMovement = [];
	target.__benchInputs = [];
	target.__benchTally = tally;
	target.__benchLongFrames = { callbacks: 0, intervals: 0, frames: [] };
	target.__worldProbeFrameProfiler = {
		/*
		================
		movement
		================
		*/
		movement( sample ) {
			displayed = sample;
			const rows = target.__benchMovement;
			const root = target.__benchRuntime, game = root?.gameplay();
			sample.path = game?.movementPath;
			const actor = root?.characterActors().find( actor => actor.gid === game?.localGid );
			if ( actor ) sample.body = { pose: { ...actor.pose }, clip: actor.clip, mountedOn: actor.mountedOn };
			if ( actor?.mountedOn ) {
				const mount = root.characterActors().find( row => row.gid === actor.mountedOn );
				if ( mount ) sample.mount = { pose: { ...mount.pose }, gid: mount.gid, height: mount.height };
			}
			rows.push( sample );
			if ( rows.length > 4096 ) rows.splice( 0, 1024 );
		},
		detailBegin( stage ) {
			if ( spans ) opened[stage] = now();
		},
		detailEnd( stage ) {
			if ( !spans || opened[stage] === undefined ) return;
			add( stage, now() - opened[stage] );
			add( stage + " n", 1 );
			opened[stage] = undefined;
		},
		renderBegin() {
			renderMark = now();
		},
		renderMark( stage ) {
			if ( !spans ) return;
			const at = now();
			add( "@" + stage, at - renderMark );
			renderMark = at;
		},
		characterBegin() {
			characterMark = now();
		},
		characterMark( stage ) {
			if ( !spans ) return;
			const at = now();
			add( "@" + stage, at - characterMark );
			characterMark = at;
		},
		characterCount( name, value = 1 ) {
			add( name, value );
		},
		/*
		================
		characterBatch

		Reasons overlap. The combination bucket is exclusive, while a fragment
		bucket answers how much submitted work carries that particular split.
		Never retain model IDs, actor IDs or animation revisions as tally keys.
		================
		*/
		characterBatch: counts ?
			( variant, actors, draws ) => {
				const fragments = variant.split( "\0" ).filter( Boolean ).map( value => value.split( ":" )[0] );
				const reasons = [ "cloth", "modifier", "glow", "fade", "tint", "light", "deferred" ].filter(
					value => fragments.includes( value )
				);
				if ( !reasons.length ) reasons.push( "plain" );
				for ( const key of [ "all", "combination:" + reasons.join( "+" ), ...reasons ] ) {
					add( "character-batch groups " + key, 1 );
					add( "character-batch actors " + key, actors );
					add( "character-batch draws " + key, draws );
				}
			} :
			undefined,
		sampleDetails: () => spans,
		worldBegin() {
			worldStart = now();
		},
		worldMark() {
			worldEnd = now();
		},
		/*
		================
		worldCount
		================
		*/
		worldCount( name, value ) {
			add( name, value );
		},
		begin() {
			displayed = undefined;
			frameStart = frameMark = now();
			measuring = target.__benchLoop === true ? target.__benchLongFrames : null;
			intervalMs = undefined;
			if ( measuring ) {
				if ( target.__benchLastFrame !== undefined ) {
					intervalMs = frameStart - target.__benchLastFrame;
					target.__benchIntervals.push( intervalMs );
				}
				target.__benchLastFrame = frameStart;
			}
			worldStart = worldEnd = 0;
			for ( const key in tally ) tally[key] = 0;
		},
		mark( stage ) {
			if ( !spans ) return;
			const at = now();
			add( "@" + stage, at - frameMark );
			frameMark = at;
		},
		end() {
			const endedAtMs = now(), elapsedMs = endedAtMs - frameStart, counts = { ...tally };
			if ( displayed ) displayed.presentedAtMs = endedAtMs;
			target.__benchRows.push( [ elapsedMs, worldEnd - worldStart, counts, frameStart ] );
			if ( target.__benchRows.length > 16384 ) target.__benchRows.splice( 0, 4096 );
			if ( !measuring || target.__benchLoop !== true || measuring !== target.__benchLongFrames ) return;
			const cpuMs = counts["cpu-ms"] ?? elapsedMs, evidence = measuring;
			// The incident threshold alone cannot prove a sub-25 ms first turn.
			// Keep constant-space opening maxima even after the frame tail rolls.
			const opening = evidence.opening ??= {
				startAtMs: frameStart,
				endAtMs: frameStart,
				windowMs: OPENING_WINDOW_MS,
				frames: 0,
				maxCpuMs: 0,
				maxElapsedMs: 0,
				maxIntervalMs: 0,
				maxPoseCreated: 0,
				maxCpuAtMs: frameStart,
				maxPoseAtMs: frameStart
			};
			if ( frameStart - opening.startAtMs < OPENING_WINDOW_MS ) {
				opening.frames++;
				opening.endAtMs = endedAtMs;
				if ( cpuMs > opening.maxCpuMs ) {
					opening.maxCpuMs = cpuMs;
					opening.maxCpuAtMs = frameStart;
				}
				const created = counts["pose-created"] ?? 0;
				if ( created > opening.maxPoseCreated ) {
					opening.maxPoseCreated = created;
					opening.maxPoseAtMs = frameStart;
				}
				opening.maxElapsedMs = Math.max( opening.maxElapsedMs, elapsedMs );
				opening.maxIntervalMs = Math.max( opening.maxIntervalMs, intervalMs ?? 0 );
			}
			const slowCallback = cpuMs > LONG_FRAME_MS, slowInterval = intervalMs > LONG_FRAME_MS;
			if ( slowCallback ) evidence.callbacks++;
			if ( slowInterval ) evidence.intervals++;
			// Preserve opening incidents even when the ordinary frame tail rolls over.
			// CPU work and displayed interval differ when scheduling or readback stalls.
			if ( (slowCallback || slowInterval) && evidence.frames.length < MAX_LONG_FRAMES ) {
				evidence.frames.push( {
					atMs: frameStart,
					endedAtMs,
					elapsedMs,
					intervalMs,
					cpuMs,
					worldMs: worldEnd - worldStart,
					revision: displayed?.revision,
					workerAtMs: displayed?.workerAtMs,
					workerDebtMs: displayed?.workerDebtMs,
					counts
				} );
			}
		}
	};
	if ( !counts ) return;
	const encoderCommands = new WeakMap(), bundleCommands = new WeakMap(), shadowPasses = new WeakSet();
	/*
	================
	wrap

	Bundle recording and playback are distinct costs. Retain only command
	counts, never resource handles, and charge each execution in its own frame.
	================
	*/
	const wrap = ( prototype, names, key, bundleKey ) => {
		for ( const name of names ) {
			const original = prototype?.[name];
			if ( typeof original !== "function" ) continue;
			prototype[name] = function( ...args ) {
				const result = original.apply( this, args );
				tally[key ?? name] = (tally[key ?? name] ?? 0) + 1;
				if ( key === "pass draws" && shadowPasses.has( this ) ) add( "shadow silhouette draws", 1 );
				if ( name === "beginRenderPass" && args[0]?.label === "character-shadow-generate" ) {
					shadowPasses.add( result );
				}
				if ( bundleKey ) {
					const commands = encoderCommands.get( this ) ?? {};
					commands[bundleKey] = (commands[bundleKey] ?? 0) + 1;
					encoderCommands.set( this, commands );
				}
				if ( name === "writeBuffer" ) {
					const data = args[2], elementBytes = data.BYTES_PER_ELEMENT ?? 1;
					add(
						"writeBuffer bytes",
						args[4] === undefined ?
							data.byteLength - (args[3] ?? 0) * elementBytes :
							args[4] * elementBytes
					);
				}
				return result;
			};
		}
	};
	const drawMethods = [ "draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect" ];
	wrap( target.GPURenderPassEncoder?.prototype, drawMethods, "pass draws" );
	wrap( target.GPURenderPassEncoder?.prototype, [ "setBindGroup" ], "pass bind groups" );
	wrap( target.GPURenderPassEncoder?.prototype, [ "setPipeline" ], "pass pipelines" );
	wrap( target.GPURenderBundleEncoder?.prototype, drawMethods, "bundle draws recorded", "draws" );
	wrap( target.GPURenderBundleEncoder?.prototype, [ "setPipeline" ], "bundle pipelines recorded", "pipelines" );
	wrap( target.GPURenderBundleEncoder?.prototype, [ "setBindGroup" ], "bundle bind groups recorded", "bind groups" );
	const bundlePrototype = target.GPURenderBundleEncoder?.prototype;
	const finishBundle = bundlePrototype?.finish;
	if ( finishBundle ) {
		bundlePrototype.finish = function( ...args ) {
			const bundle = finishBundle.apply( this, args );
			bundleCommands.set( bundle, { ...(encoderCommands.get( this ) ?? {}) } );
			encoderCommands.delete( this );
			return bundle;
		};
	}
	const passPrototype = target.GPURenderPassEncoder?.prototype;
	const executeBundles = passPrototype?.executeBundles;
	if ( executeBundles ) {
		passPrototype.executeBundles = function( bundles ) {
			// WebGPU accepts an iterable; materialize once so generators are not
			// consumed by counting before the actual API receives them.
			const submitted = Array.from( bundles );
			const result = executeBundles.call( this, submitted );
			add( "executeBundles", 1 );
			for ( const bundle of submitted ) {
				const commands = bundleCommands.get( bundle );
				add( "bundles executed", 1 );
				if ( !commands ) {
					add( "untracked bundles executed", 1 );
					continue;
				}
				for ( const key of [ "draws", "pipelines", "bind groups" ] ) {
					add( "bundle " + key + " executed", commands[key] ?? 0 );
				}
			}
			return result;
		};
	}
	wrap(
		target.GPUComputePassEncoder?.prototype,
		[ "dispatchWorkgroups", "dispatchWorkgroupsIndirect" ],
		"dispatches"
	);
	wrap( target.GPUComputePassEncoder?.prototype, [ "setBindGroup" ], "compute bind groups" );
	wrap( target.GPUDevice?.prototype, [ "createRenderBundleEncoder" ], "bundles recorded" );
	wrap( target.GPUQueue?.prototype, [ "writeBuffer" ] );
	wrap( target.GPUQueue?.prototype, [ "writeTexture" ] );
	wrap( target.GPUQueue?.prototype, [ "submit" ] );
	wrap( target.GPUDevice?.prototype, [ "createBindGroup", "createBuffer", "createCommandEncoder" ] );
	wrap( target.GPUCommandEncoder?.prototype, [ "beginRenderPass", "beginComputePass" ], "passes" );
}

/*
================
measure

Runs one scenario for ms while drive does its input, and returns its frame
statistics. The rAF loop records frame intervals; the frame probe records
main-thread frame and world time. windowMs is the page-clock span the
counted intervals cover. The CPU frame figures (frame-budget.mjs) take
frameLimit, the player's presentation limit (0 for none), as the display
period when one is set.
================
*/
export async function measure( page, name, ms, drive, frameLimit = 0 ) {
	await page.evaluate( () => {
		globalThis.__benchRows.length = 0;
		globalThis.__benchMovement.length = 0;
		globalThis.__benchInputs.length = 0;
		globalThis.__benchLongFrames = { callbacks: 0, intervals: 0, frames: [] };
		globalThis.__benchIntervals = [];
		globalThis.__benchLoop = true;
		globalThis.__benchLastFrame = undefined;
	} );
	const poseBefore = await poseWorkOf( page );
	const started = Date.now();
	await drive( () => Date.now() - started < ms );
	const poseWork = poseWorkWindow( poseBefore, await poseWorkOf( page ) );
	const [intervals, rows, movement, inputs, longFrames, timeOriginMs, lastFrameMs] = await page.evaluate( () => {
		globalThis.__benchLoop = false;
		return [
			globalThis.__benchIntervals.slice( 2 ),
			globalThis.__benchRows.slice( 2 ),
			globalThis.__benchMovement,
			globalThis.__benchInputs,
			globalThis.__benchLongFrames,
			performance.timeOrigin,
			globalThis.__benchLastFrame
		];
	} );
	const sorted = [ ...intervals ].sort( ( a, b ) => a - b ), at = q => sorted[Math.floor( (sorted.length - 1) * q )];
	const mean = list => list.reduce( ( a, b ) => a + b, 0 ) / Math.max( 1, list.length );
	const tally = {};
	for ( const [, , counts] of rows ) for ( const key in counts ) tally[key] = (tally[key] ?? 0) + counts[key];
	// Preserve rare incidents before the per-frame averages round them away.
	// These totals cover the retained rows, whose count is reported explicitly.
	const countTotals = { ...tally };
	const workload = workloadEvidence( rows, timeOriginMs );
	for ( const key in tally ) tally[key] = Number( (tally[key] / Math.max( 1, rows.length )).toFixed( 2 ) );
	return {
		name,
		timeOriginMs,
		poseWork,
		frames: intervals.length,
		fps: 1000 / mean( intervals ),
		// The span the counted intervals cover (page performance.now() ms):
		// fps is frames over exactly this span.
		windowMs: { start: lastFrameMs - intervals.reduce( ( a, b ) => a + b, 0 ), end: lastFrameMs },
		p50: at( .5 ),
		p95: at( .95 ),
		p99: at( .99 ),
		max: sorted.at( -1 ),
		main: mean( rows.map( r => r[0] ) ),
		...cpuFrameStats( rows.map( r => r[0] ), intervals, frameLimit ),
		world: mean( rows.map( r => r[1] ) ),
		// Incidents cover the full window even when average timings use the frame tail.
		callbacksOver50Ms: longFrames.callbacks,
		intervalsOver50Ms: longFrames.intervals,
		longFrames: longFrames.frames,
		opening: longFrames.opening ?? null,
		movement,
		inputs,
		counts: tally,
		countTotals,
		countedFrames: rows.length,
		workload
	};
}

/*
================
workloadEvidence

Which counted frames drew the combat workload (an effect actor, a live
particle), in total and per second of the window, with the window's first
frame on the page and wall clocks. A window average says effects existed
somewhere in it; this says when, so a capture taken at a known wall time
can be matched to the frames around it.
================
*/
export function workloadEvidence( rows, timeOriginMs ) {
	const startPageMs = rows[0]?.[3] ?? 0, timeline = [];
	let effectFrames = 0, particleFrames = 0;
	for ( const [, , counts, at] of rows ) {
		const second = Math.max( 0, Math.floor( ((at ?? startPageMs) - startPageMs) / 1000 ) );
		const slot = timeline[second] ??= { frames: 0, effectFrames: 0, particleFrames: 0 };
		slot.frames++;
		if ( (counts["effect-actors"] ?? 0) > 0 ) {
			slot.effectFrames++;
			effectFrames++;
		}
		if ( (counts.particles ?? 0) > 0 ) {
			slot.particleFrames++;
			particleFrames++;
		}
	}
	for ( let i = 0; i < timeline.length; i++ ) timeline[i] ??= { frames: 0, effectFrames: 0, particleFrames: 0 };
	return {
		startPageMs,
		startWallMs: timeOriginMs + startPageMs,
		frames: rows.length,
		effectFrames,
		particleFrames,
		timeline
	};
}

// The share of a combat window's frames that must draw effect actors and
// live particles. A busy crowd recasts its imbues continuously (the PC's
// drag windows drew ~20 effect actors on average), so a lower share means
// the effects were not drawn, not that combat paused.
export const COMBAT_FRAME_SHARE = 0.9;

/*
================
verifyCombatWorkload

Refuses a combat window whose frames did not draw its workload: server
receipts prove casts were accepted, not that the client drew their effects.
================
*/
export function verifyCombatWorkload( workload, name ) {
	const need = Math.ceil( workload.frames * COMBAT_FRAME_SHARE );
	if ( workload.frames > 0 && workload.effectFrames >= need && workload.particleFrames >= need ) return;
	throw Error(
		`${name}: combat workload missing: effect actors in ${workload.effectFrames}, particles in ${workload.particleFrames} ` +
			`of ${workload.frames} frames (need ${need} each)`
	);
}

/*
================
readReviveAdmission

Failure-only allowlist. Missing vitals are admission evidence, not proof of
death. Do not serialize session objects, character names, errors or tokens.
This function is self-contained for page.evaluate.
================
*/
/** @param {any} [target] */
export function readReviveAdmission( target = globalThis ) {
	const root = target.__benchRuntime;
	const game = root?.gameplay();
	const gid = Number.isFinite( game?.localGid ) ? game.localGid : null;
	const vital = gid ? game?.vitals?.find( row => row.gid === gid ) : undefined;
	const entity = gid ? root?.entities()?.find( row => row.gid === gid ) : undefined;
	const hp = Number.isFinite( vital?.hp ) ? vital.hp : null;
	let state = "nonpositive-hp";
	if ( !root ) state = "missing-runtime";
	else if ( !game ) state = "missing-gameplay";
	else if ( !gid ) state = "missing-local-identity";
	else if ( !vital ) state = "missing-local-vital";
	else if ( hp === null ) state = "missing-hp";
	else if ( hp > 0 ) state = "positive-hp";
	return {
		state,
		localGid: gid,
		localEntityPresent: !!entity,
		localVitalPresent: !!vital,
		hp,
		maxHp: Number.isFinite( vital?.maxHp ) ? vital.maxHp : null,
		deathState: typeof vital?.deathState === "boolean" ? vital.deathState : null,
		lifeState: Number.isFinite( entity?.appearanceState?.[0] ) ? entity.appearanceState[0] : null,
		level: Number.isFinite( game?.progression?.level ) ? game.progression.level : null
	};
}

/*
================
revive

The scratch character may have died in an earlier run; a benchmark of a
corpse measures nothing. Revives it in place (rebirth choice 2) and waits
for health.
================
*/
export async function revive( page ) {
	/*
	================
	alive
	================
	*/
	const alive = () =>
		page.evaluate( () => {
			const game = globalThis.__benchRuntime.gameplay();
			return (game.vitals?.find( v => v.gid === game.localGid )?.hp ?? 0) > 0;
		} );
	if ( await alive() ) return;
	console.log( "  waiting for positive local HP; attempting eligible scratch-character rebirth" );
	for ( let attempt = 0; attempt < 20 && !await alive(); attempt++ ) {
		await page.evaluate( () =>
			globalThis.__benchRuntime.session( { kind: "gameplay", command: { kind: "rebirth", choice: 2 } } )
		);
		await page.waitForTimeout( 1000 );
	}
	if ( !await alive() ) {
		const admission = await page.evaluate( readReviveAdmission ).catch( () => ({ state: "unavailable" }) );
		throw Error( `the scratch character could not be revived; admission: ${JSON.stringify( admission )}` );
	}
}

/*
================
openClient

Resets the scratch character to fixture, boots the client at 1600x900,
revives the character if it died and lets the world settle. Returns the
browser and page; close the browser when done. counts and spans are
instrument's options. lineInfo launches V8 with detailed line positions,
for CPU profiles that attribute time to source lines. gpuTiming opens the
page with the renderer's GPU pass timestamps on (gpu-timing=1).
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
	await resetMissionMovementFixture( { characterName: CHARACTER, fixture, timeoutMs: 60000 } );
	phases.mark( "fixture" );
	const { browser, page } = await launchProbeBrowser( {
		headed,
		backgroundThrottling,
		extraBrowserArgs: lineInfo ? [ DETAILED_LINE_INFO ] : []
	} );
	phases.mark( "browser" );
	try {
		await page.addInitScript(
			options => {
				localStorage.setItem( "sro:v1150:video-options:1", JSON.stringify( options ) );
			},
			videoOptions ?? {
				...defaultVideoOptions(),
				frameLimit,
				records: defaultVideoOptions().records.map( row =>
					row.map( ( value, slot ) => slot === 1 ? shadowDetail : value )
				)
			}
		);
		// Experimental rows a bench sets (the client's own store, read at boot:
		// experimental-options.ts EXPERIMENTAL_STORAGE_KEY); every other row
		// keeps its default.
		if ( experimental ) {
			await page.addInitScript( record => {
				localStorage.setItem( "sro:v1150:experimental-options:3", JSON.stringify( record ) );
			}, experimental );
		}
		await page.addInitScript( instrument, { counts, spans } );
		await bootPlayableSession( page, CHARACTER, beforeLogin, { search: gpuTiming ? "?gpu-timing=1" : "" } );
		phases.mark( "session" );
		await page.evaluate( () => globalThis.__benchRuntime = globalThis.__playableRuntime );
		await page.setViewportSize( VIEWPORT );
		await revive( page );
		phases.mark( "revive" );
		await settleWorld( page );
		phases.mark( "settle" );
		console.log( `  client ready: ${phases.report()}` );
		if ( cpuRate !== 1 ) {
			const cdp = await page.context().newCDPSession( page );
			await cdp.send( "Emulation.setCPUThrottlingRate", { rate: cpuRate } );
		}
	} catch ( error ) {
		console.error(
			"Client boot evidence:",
			await page.evaluate( () => ({
				status: document.querySelector( "output" )?.textContent,
				session: globalThis.__playableRuntime?.sessionState()?.phase
			}) ).catch( () => null )
		);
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

Use the real option draft and Apply path; leave the window open for inspection.
================
*/
export async function selectFrameLimit( page, limit ) {
	const index = frameLimits().indexOf( limit );
	if ( index < 0 ) throw Error( `Unsupported frame limit ${limit}` );
	await page.keyboard.press( "Escape" );
	await page.locator( '[data-ui-id="open-window:Option"]' ).click();
	for ( let i = 0; i < 10; i++ ) await page.locator( '[data-ui-id="option-video-down"]' ).click();
	await page.locator( '[data-ui-id="option-video-combo:-3"]' ).click();
	await page.locator( `[data-ui-id="option-video-choice:-3:${index}"]` ).click();
	await page.locator( '[data-ui-id="option-apply"]' ).click();
}

/*
================
pageMetrics

Chrome's Performance.getMetrics for a CDP session as { name: value }
(TaskDuration, JSHeapUsedSize, JSHeapTotalSize, Nodes, JSEventListeners,
...). The session must have sent Performance.enable.
================
*/
export async function pageMetrics( cdp ) {
	const { metrics } = await cdp.send( "Performance.getMetrics" );
	return Object.fromEntries( metrics.map( metric => [ metric.name, metric.value ] ) );
}

// --memory samples the heap this often inside a span: often enough to see a
// sawtooth's peaks at a few collections a second, rare enough to cost the
// page nothing measurable.
const MEMORY_SAMPLE_MS = 250;

/*
================
createCaptures

Optional captures around spans of a run: a CPU profile and a sampled
allocation profile per span (written to dir as NAME.cpuprofile and
NAME.heapprofile), the JS heap's start, peak and end per span (memory),
and one Chrome trace of the whole run. stop() returns the span's sampled
allocation in bytes, or null without --heap; memorySpan() the last span's
heap, or null without memory.
================
*/
/**
 * @param {import("playwright-core").Page} page
 * @param {{ dir?: string | null, cpu?: boolean, heap?: boolean, memory?: boolean, trace?: string | null }} options
 */
export async function createCaptures(
	page,
	{ dir = null, cpu = false, heap = false, memory = false, trace = null } = {}
) {
	// A sampled trace already starts V8's internal CPU profiler. Keep each
	// capture to one sampler; separate runs also make their overhead explicit.
	if ( cpu && trace ) throw Error( "Choose --cpu or --trace per run; sampled traces already include CPU profiles" );
	const cdp = cpu || heap || memory ? await page.context().newCDPSession( page ) : null;
	if ( memory ) await cdp.send( "Performance.enable" );
	let sampler = null, heapSamples = [], lastMemory = null;
	const sampleHeap = async () => {
		const metrics = await pageMetrics( cdp );
		heapSamples.push( { used: metrics.JSHeapUsedSize, total: metrics.JSHeapTotalSize, nodes: metrics.Nodes } );
	};
	if ( dir ) await mkdir( dir, { recursive: true } );
	if ( cpu ) {
		await cdp.send( "Profiler.enable" );
		await cdp.send( "Profiler.setSamplingInterval", { interval: 50 } );
	}
	if ( heap ) await cdp.send( "HeapProfiler.enable" );
	const tracing = trace ?
		await startChromeTraceCapture( page, {
			categories: [ ...DEFAULT_BROWSER_EVENT_LOOP_TRACE_CATEGORIES, "disabled-by-default-v8.cpu_profiler" ]
		} ) :
		null;
	return {
		/*
		================
		start
		================
		*/
		async start() {
			if ( memory ) {
				heapSamples = [];
				await sampleHeap();
				sampler = setInterval( () => void sampleHeap().catch( () => {} ), MEMORY_SAMPLE_MS );
			}
			if ( cpu ) await cdp.send( "Profiler.start" );
			if ( heap ) {
				await cdp.send( "HeapProfiler.startSampling", {
					samplingInterval: HEAP_SAMPLING_BYTES,
					includeObjectsCollectedByMajorGC: true,
					includeObjectsCollectedByMinorGC: true
				} );
			}
		},
		/*
		================
		stop
		================
		*/
		async stop( name ) {
			if ( memory ) {
				clearInterval( sampler );
				await sampleHeap();
				const used = heapSamples.map( sample => sample.used );
				lastMemory = {
					startMB: used[0] / 1048576,
					peakMB: Math.max( ...used ) / 1048576,
					endMB: used[used.length - 1] / 1048576,
					// Drops between samples are collections: the sum of what each
					// freed is garbage made in the span, a floor on allocation.
					collectedMB: used.reduce( ( sum, value, i ) =>
						sum + Math.max( 0, (used[i - 1] ?? value) - value ), 0 ) /
						1048576,
					nodes: heapSamples[heapSamples.length - 1].nodes,
					samples: used.length
				};
			}
			if ( cpu ) {
				const { profile } = await cdp.send( "Profiler.stop" );
				await writeFile( `${dir}/${name}.cpuprofile`, JSON.stringify( profile ) );
			}
			if ( !heap ) return null;
			const { profile } = await cdp.send( "HeapProfiler.stopSampling" );
			await writeFile( `${dir}/${name}.heapprofile`, JSON.stringify( profile ) );
			return profile.samples.reduce( ( sum, sample ) => sum + sample.size, 0 );
		},
		/*
		================
		memorySpan
		================
		*/
		memorySpan: () => lastMemory,
		/*
		================
		finish
		================
		*/
		async finish() {
			if ( !tracing ) return;
			await tracing.stop( { rawOutputPath: trace } );
		}
	};
}

/*
================
poseWorkOf

The renderer's pose work counters (characters.ts stats().poseWork), or
null when the page has no bench runtime or its renderer has none.
================
*/
function poseWorkOf( page ) {
	return page.evaluate( () => globalThis.__benchRuntime?.characterStats?.().poseWork ?? null );
}
