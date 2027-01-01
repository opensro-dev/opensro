/*
===========================================================================

runtime-frame.ts - the runtime's frame loop, in its fixed stage order

The display's refresh (displayFrame) delivers input and admits a frame;
the frame (frame) runs every owner's step in the order the execution
contract checks (execution-contract.json sequences), with its one
awaited readback (the sealed frame barrier); a hidden or starved window
gets delivery-paced maintenance frames instead (hiddenFrame). The owners
are runtime.ts's: this module calls them, and creates only the stages the
frame alone steps (the interface stage, the session phase, the standing
status), beside the loop's own counters (the frame token, the frame id,
the starved flag). The character presentation's inputs (the mover's frame,
the mall outfit) are runtime.ts's step, prepareCharacters: they reach
owner internals the loop does not see.

The session state the worker publishes is read by both halves: the loop
writes it (receiveSession) into runtime.ts's state record. What the loop
reaches, and how, is runtime-frame-ports.ts.

===========================================================================
*/

import { nativeHeadingYaw } from "@/engine/foundation/math/angles";
import { isDeviceCreationRefusal } from "@/engine/foundation/rendering/device-recovery";
import { isStartStall } from "@/engine/foundation/rendering/device-start";
import { hiddenFrameRenders } from "@/engine/foundation/rendering/hidden-render";
import { createCrowdCadence } from "@/engine/foundation/rendering/native-cadence";
import { sampleWorldClock } from "@/engine/foundation/gameplay/world-clock";
import { worldAudioPosition } from "@/engine/foundation/world/world-space";
import { activeWorldLayers } from "@/engine/foundation/world/world-layers";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { Renderer } from "@/engine/contracts/runtime";
import type { UiSemantics } from "@/engine/contracts/ui";
import { creationPreview, creationStage, dockActive, streamsWorld, titleMusic } from "./runtime-phases";
import { frameProbe, recordBenchFrame } from "./frame-probes";
import { createUiStage } from "./runtime-ui-stage";
import { createSessionPhase } from "./runtime-session-phase";
import { createStatus } from "./runtime-status";
import { createTavernSounds } from "./tavern-sounds";
import { match } from "./dart-scene";
import { performanceStart } from "./kali-scene";
import type { FrameLoop, FramePorts } from "./runtime-frame-ports";

// A hidden tab gets no animation frames. Native keeps its game loop running
// while minimized; this port keeps consuming the world journal (which fails
// the session when unacknowledged) at this pace, driven by worker messages.
const MOBILE_RESTART_CODE = "ios_unclean_restart";
const HIDDEN_FRAME_MS = 100;
// A visible window the compositor stopped drawing (occluded, off-screen)
// gets no animation frames either, without being reported hidden. A frame
// this long overdue after the last one finished is starved, not slow: even a
// throttled display callback arrives several times a second.
const STARVED_FRAME_MS = 250;
// #4882: a device the browser refuses to create survives a tab reload (the
// GPU process keeps it), so the report names the one cure.
const DEVICE_REFUSAL_REMEDY = "Fully close and reopen your browser — reloading this tab is not enough.";
// The graphics process all windows of a browser share did not answer in time.
// Players reloaded for up to 16 minutes (2027-01-01), which only asks it again.
const START_STALL_REMEDY =
	"Your graphics card is not answering. Close other game windows or tabs, then reload this page.";
// Weather the world shows when the server published none.
const CLEAR_WEATHER = { mode: 1, amount: 0 } as const;
// The renderer and audio clocks count seconds; the frame clock milliseconds.
const MS_PER_SECOND = 1000;

/*
================
rendererFailureText

The renderer's error, and behind it what the player can do about it when
something is known to help.
================
*/
export function rendererFailureText( error: string | null ): string {
	const failure = `Renderer failed: ${error}`;
	if ( isDeviceCreationRefusal( error ) ) return endSentence( failure ) + DEVICE_REFUSAL_REMEDY;
	return isStartStall( error ) ? endSentence( failure ) + START_STALL_REMEDY : failure;
}

/*
================
endSentence

The text as a sentence another one can follow.
================
*/
function endSentence( text: string ): string {
	return text.endsWith( "." ) ? text + " " : text + ". ";
}

/*
================
startFrameLoop

Asks for the first display refresh and arms the hidden-frame waiter; the
loop then runs until the lifetime is disposed. The returned FrameLoop
answers for the stages only the loop holds.
================
*/
export function startFrameLoop( ports: FramePorts ): FrameLoop {
	const crowd = createCrowdCadence();
	let restart = ports.restart;
	// Read one by one, not destructured: the execution map follows a
	// property read to the owner behind it (tools/execution/facts.mjs).
	const lifetime = ports.lifetime, dispose = ports.dispose, state = ports.state, input = ports.input;
	const simulation = ports.simulation, frameWork = ports.frameWork, framePacing = ports.framePacing;
	const renderer = ports.renderer, characters = ports.characters, telemetry = ports.telemetry;
	const assets = ports.assets, platform = ports.platform, publication = ports.publication, clock = ports.clock;
	const sounds = ports.sounds, presentation = ports.presentation, frontend = ports.frontend;
	const tavernSounds = createTavernSounds();
	const frontendReadiness = ports.frontendReadiness, selection = ports.selection, ui = ports.ui;
	const audio = ports.audio, world = ports.world, keys = ports.keys, trace = ports.trace;
	const navigation = ports.navigation, entry = ports.entry, hover = ports.hover, sessions = ports.sessions;
	const worldInput = ports.worldInput, uiCadence = ports.uiCadence, runtimeErrors = ports.runtimeErrors;
	const releaseWatch = ports.releaseWatch, incidents = ports.incidents, uiEvents = ports.uiEvents;
	const prepareCharacters = ports.prepareCharacters;
	let frameToken = 0, frameId = 0;
	// The display stopped asking for frames while the document stays visible.
	let starved = false;
	let uiStepped = false, drawDue = false, uploading = false;
	const uiStage = createUiStage( {
		step: ( now, frontendState, worldPresented ) => uiStep( now, frontendState, worldPresented ),
		present: semantics => platform.presentUi( semantics ),
		presentLoading: state => platform.presentLoading( state ),
		progress: () => assets.progress(),
		// A refused release protocol names its remedy (the session's error).
		outdated: () => state.session?.releaseOutdated === true ? state.session.error : undefined
	}, uiCadence );
	const sessionPhase = createSessionPhase( {
		phase: () => state.session?.phase,
		refused: () => state.session?.releaseOutdated === true,
		keepAwake: active => platform.setKeepAwake( active ),
		retryTransient: () => {
			world.retryTransient();
			navigation.retryTransient();
		},
		release: ( now, triggered, refused ) => {
			releaseWatch.step( now, triggered, refused );
			platform.presentUpdate( releaseWatch.notice( refused ) );
		}
	} );
	const status = createStatus( {
		update: ( source, error ) => runtimeErrors.update( source, error ),
		updateHeld: ( source, error, now, standingMs ) => runtimeErrors.updateHeld( source, error, now, standingMs ),
		charactersError: () => characters.error(),
		navigationError: () => navigation.error(),
		navigationReconnecting: () => navigation.reconnecting(),
		navigationPhase: () => navigation.phase(),
		worldError: () => world.error(),
		worldReconnecting: () => world.reconnecting(),
		audioError: () => audio.error(),
		interfaceError: () => ui.resourceError(),
		assetsError: () => {
			const health = assets.health();
			return health.phase === "failed" ? health.error : null;
		},
		degradations: () => characters.takePresentationDegradations(),
		degraded: ( code, message ) =>
			sessions.send( { kind: "client-report", incidentKind: "degraded", code, message } ),
		terminalFailures: () => {
			incidents.asset( "world_asset_failed", world.terminalFailure() );
			incidents.asset( "navigation_asset_failed", navigation.terminalFailure() );
		},
		rendererPhase: () => renderer.phase(),
		tick: () => clock.tick(),
		acknowledged: () => clock.acknowledged(),
		sessionPhase: () => state.session?.phase,
		entities: () => presentation.count(),
		dockReady: () => characters.dockReady(),
		dockPick: () => worldInput.dockPick(),
		characterStats: () => renderer.characterStats(),
		shownCharacters: () => characters.shownCharacters(),
		admittedRegion: () => presentation.gameplay()?.navigationRegion,
		musicStatus: () => audio.musicStatus(),
		uiStats: () => ui.stats(),
		worldStats: () => renderer.worldStats(),
		report: text => platform.report( text )
	} );

	/*
	================
	uiStep

	The interface's frame: what it shows of the world, the session and the
	loading. Layout and picking share logical UI pixels; the world retains
	its full backing resolution.
	================
	*/
	function uiStep( now: number, frontendState: FrontendSnapshot, worldPresented: boolean ): UiSemantics | null {
		const viewport = platform.readUiViewport();
		return ui.step(
			{
				worldError: world.error() ?? navigation.error(),
				worldRetrying: world.error() ? world.reconnecting() : navigation.reconnecting(),
				resourceError: (!entry.localReady() || !entry.baselineReady() ? characters.error() : null) ??
					(!entry.audioReady() ? audio.error() : null),
				simulationTimeMs: clock.timeMs(),
				hoveredEntity: hover.hovered(),
				dropNamesHeld: input.dropNamesHeld(),
				blindHeld: worldPresented && input.blindHeld(),
				travel: entry.sent() ? null : presentation.travel(),
				worldTransitionRegion: world.loadingRegion(),
				loadingProgress: entry.progress(),
				berserkGauge: characters.orbGauge(),
				frontend: frontendState,
				session: state.session,
				gameplay: uiGameplay(),
				entities: presentation.entities(),
				width: viewport.width,
				height: viewport.height,
				worldReady: entry.sent() || entry.ready()
			},
			now,
			frameProbe()
		);
	}

	/*
	================
	markStage
	================
	*/
	function markStage( name: string ) {
		frameProbe()?.mark( name );
		telemetry.stage( name );
	}

	/*
	================
	uiStepKey

	What forces an immediate interface step when it changes.
	================
	*/
	function uiStepKey( phase: string, visibleAgain: boolean ): string {
		const viewport = platform.readUiViewport();
		return phase + ":" + (state.session?.phase ?? "") + ":" + viewport.width + "x" + viewport.height + ":" +
			visibleAgain;
	}

	/*
	================
	runtimeFailed

	Ends the runtime on a failure: the page shows it, and the Agent gets it
	as a client incident with its stack. The incident is filed before the
	owners are disposed; the stopping worker sends it (simulation/host.ts).
	A crash used to reach only the screen (thread 1582812394223042640).
	================
	*/
	function runtimeFailed( text: string, error?: unknown ) {
		platform.report( text, error );
		try {
			incidents.crash( text, error );
		} catch {
			// The session may already be gone; dispose proceeds.
		}
		dispose();
	}

	/*
	================
	ownersHealthy

	Worker death is terminal for this runtime. Reload creates fresh owners;
	silently retrying a terminated worker cannot restore its resource state.
	A failed input owner ends the runtime.
	================
	*/
	function ownersHealthy(): boolean {
		const assetHealth = assets.health();
		if ( assetHealth.phase === "failed" ) {
			throw new Error( `Assets failed: ${assetHealth.error}. Reload to restart.` );
		}
		const inputError = input.error();
		if ( !inputError ) return true;
		runtimeFailed( `Runtime failed: Input: ${inputError}` );
		return false;
	}

	/*
	================
	receiveSession
	================
	*/
	function receiveSession() {
		const published = simulation.pollSession();
		if ( !published ) return;
		state.session = published;
		if ( restart && (published.phase === "character-select" || published.phase === "world") ) {
			sessions.send( {
				kind: "client-report",
				incidentKind: "degraded",
				code: MOBILE_RESTART_CODE,
				message: restart
			} );
			restart = undefined;
		}
		characters.crestSource( published.marksBase, published.crestPrefix );
	}

	/*
	================
	receiveWorld

	The worker's next world publication; false when applying it failed and
	the runtime ended.
	================
	*/
	function receiveWorld(): boolean {
		const batch = simulation.pollWorld();
		if ( !batch ) return true;
		try {
			publication.receive( batch );
			return true;
		} catch ( error ) {
			runtimeFailed( `Runtime failed: World publication: ${String( error )}`, error );
			return false;
		}
	}

	/*
	================
	simulationHealthy
	================
	*/
	function simulationHealthy(): boolean {
		const simulationError = simulation.error();
		if ( !simulationError ) return true;
		platform.report( `Simulation failed: ${simulationError}` );
		dispose();
		return false;
	}

	/*
	================
	presentScene

	The creation preview's camera and the world clock.
	================
	*/
	function presentScene( frontendState: FrontendSnapshot ) {
		renderer.setCharacterPreview(
			creationPreview( frontendState.phase ) ? frontendState.creation?.camera ?? null : null
		);
		renderer.setWorldClock(
			sampleWorldClock( ui.debugClockSeed( presentation.gameplay()?.worldClock, clock.timeMs() ), clock.timeMs() )
		);
	}

	/*
	================
	presentWorldState

	The mall preview's state, the weather (a ranked duel's rain too),
	the seasonal decoration the server's event groups set, a firework
	show, and a duel spectator's camera (stepSpectator), ahead of the
	frame's camera keys.
	================
	*/
	function presentWorldState( worldPresented: boolean ) {
		// Position world decals after the actor owner has submitted this frame.
		renderer.setSelectionDecal( worldPresented ? selection.decal( "world" ) : null );
		ui.mallPreviewState( characters.mallPreviewState() );
		// Port-only, custom (SRO_PVP_QUEUE): a standing duel brings the
		// same dark rain as Cerberus' row until the match is over.
		const duel = presentation.gameplay()?.pvpDuel?.match;
		const eventRain = characters.eventRain() || (!!duel && duel.phase !== "over");
		const show = presentFireworks( worldPresented );
		// Port-only, custom (SRO_FIREWORKS): a show's night is a clear one.
		const weather = show?.nearness ? CLEAR_WEATHER : presentation.gameplay()?.weather ?? CLEAR_WEATHER;
		renderer.setWeather( worldPresented ? { ...weather, eventRain } : null );
		renderer.setWorldLayers( activeWorldLayers( presentation.gameplay()?.eventGroups ) );
		stepSpectator( worldPresented );
	}

	/*
	================
	presentFireworks

	Port-only, custom (SRO_FIREWORKS): the show the player is at, to the
	picture and to the sound (runtime-fireworks.ts).
	================
	*/
	function presentFireworks( worldPresented: boolean ) {
		const game = worldPresented ? presentation.gameplay() : null;
		const show = ports.fireworks.shown( game, clock.timeMs(), input.camera()?.yaw );
		renderer.setFireworks( show );
		audio.fireworks( show );
		return show;
	}

	/*
	================
	stepSpectator

	Port-only, custom (SRO_PVP_QUEUE): while the player watches a ranked
	duel, once the world stands after the trip there, the keys and the
	camera fly free (runtime-keys.ts, world-camera.ts); the watch's end,
	or a world not yet presented, lands them back on the follow. Each
	frame the damage numbers' range follows the spectator's eye (the
	interface's follows in uiGameplay).
	================
	*/
	function stepSpectator( worldPresented: boolean ) {
		const watching = worldPresented && !!presentation.gameplay()?.pvpDuel?.watching;
		characters.setObserver( watching ? world.spectatorFocus() : null );
		if ( watching === keys.spectating() ) return;
		keys.setSpectator( watching );
		world.setSpectatorCamera( watching );
	}

	/*
	================
	uiGameplay

	The gameplay the interface reads. Port-only, custom (server
	SRO_PVP_QUEUE): while a ranked duel's spectator flies the camera, the
	pose the interface measures from is their eye, so the name boards'
	range (name-visibility.ts nameInRange) and the minimap follow what they
	watch, not the hidden body at the spot's centre (owner, 2026-12-12:
	"it doesn't show name tags").
	================
	*/
	function uiGameplay(): GameplayState | null {
		const game = presentation.gameplay();
		const focus = keys.spectating() ? world.spectatorFocus() : null;
		if ( !game?.pose || !focus ) return game;
		return { ...game, pose: { ...game.pose, ...focus } };
	}

	/*
	================
	cameraYaw

	CGInterface_UpdateCameraOrbitTarget (68F830) locks third person behind
	the drawn body's turning yaw (+0x88, written per step by 86CBA0), not
	the logical heading, which snaps on each click.
	================
	*/
	function cameraYaw( follow: { readonly yaw?: number; } | null | undefined ): number | undefined {
		const pose = presentation.gameplay()?.pose;
		return follow?.yaw ?? (pose ? nativeHeadingYaw( pose.angle ) : undefined);
	}

	/*
	================
	stepNavigation

	Dungeon visibility depends on admitted navigation ownership. Waiting for
	the first visible draw here deadlocks first entry into a dungeon.
	Admitted navigation is retained while offline, but no late navigation
	command goes into the disconnected simulation. A page returning to view
	hands its return to the step: a slept or frozen page never ran the
	admission window it would otherwise be failed for (#2337).
	================
	*/
	function stepNavigation( now: number, worldPresented: boolean, visibleAgain: boolean ) {
		if ( worldPresented && state.session?.phase !== "world" ) return;
		const game = presentation.gameplay();
		navigation.step(
			worldPresented ? game?.pose ?? null : null,
			game?.navigationRegion,
			game?.navigationFailure,
			game?.navigationRequestId,
			now,
			visibleAgain
		);
	}

	/*
	================
	prepareAudio

	The title music, and the interface and combat sounds the next frames
	may play.
	================
	*/
	function prepareAudio( phase: string, worldPresented: boolean ) {
		const game = presentation.gameplay();
		tavernSounds(
			performance.now(),
			worldPresented && globalThis.document?.visibilityState !== "hidden" && game?.boat === 1 ?
				game.pose :
				undefined,
			match,
			performanceStart,
			audio.enqueue
		);
		audio.music( titleMusic( phase ), worldPresented );
		audio.prepareUi( phase !== "world" );
		audio.prepareCombat(
			worldPresented ? presentation.gameplay() : null,
			presentation.entities(),
			characters.effectCatalog()
		);
	}

	/*
	================
	rendererFailed

	The on-screen renderer error is cut off, so before disposing the full
	error text and the adapter facts are filed as an incident (#2337).
	Best-effort: a dead session must not stop the dispose.
	================
	*/
	function rendererFailed() {
		platform.report( rendererFailureText( renderer.error() ) );
		try {
			incidents.renderer();
		} catch {
			// The session may already be gone; dispose proceeds.
		}
		dispose();
	}

	/*
	================
	displayFrame

	Deliver input on each display opportunity, then admit presentation work.
	A maintenance frame (hiddenFrame's, run by a worker delivery instead of
	RAF) is paced and budgeted as hidden whatever the document reports: no
	display asked for it.
	================
	*/
	function displayFrame( now: number, maintenance = false ): void {
		if ( lifetime.disposed() ) return;
		if ( !maintenance ) starved = false;
		const visible = !maintenance && globalThis.document?.visibilityState !== "hidden";
		try {
			// Input is delivered even when this display refresh needs no new draw.
			const commands = input.drain();
			if ( commands ) simulation.sendInput( commands );
			// Paced-out refreshes still measure the display period for the budget.
			frameWork.display( now, visible );
			// A frame the GPU cannot start yet would only be older when shown.
			const waiting = visible && renderer.frameQueueFull();
			if ( waiting ) frameWork.hold();
			if ( waiting || !framePacing.admit( now, visible ) ) {
				lifetime.frameRequested( requestAnimationFrame( displayFrame ) );
				return;
			}
		} catch ( error ) {
			runtimeFailed( `Runtime failed: Input: ${String( error )}`, error );
			return;
		}
		void frame( now, visible );
	}

	/*
	================
	frame

	One frame in the fixed stage order. Whichever of RAF and a hidden
	delivery ran it retires the other (frameToken).
	================
	*/
	async function frame( now: number, visible: boolean ): Promise<void> {
		if ( lifetime.disposed() ) return;
		frameToken++;
		const cpuStart = performance.now();
		frameWork.begin( now, visible );
		renderer.setFrameWork?.( frameWork );
		characters.frameWork( frameWork );
		frameId++;
		telemetry.begin( cpuStart );
		frameProbe()?.begin( frameId );
		try {
			if ( !ownersHealthy() ) return;
			// Finish the previous snapshot before admitting any new inputs.
			const completed = characters.completeStaged?.();
			if ( completed ) frameProbe()?.characterCount( "crowd-completed", 1 );
			markStage( "crowd-publication" );
			receiveSession();
			if ( !receiveWorld() ) return;
			clock.receive( simulation.poll() );
			if ( !simulationHealthy() ) return;
			const listener = presentation.gameplay()?.pose;
			sounds.play( presentation.takeSounds(), now, clock.timeMs(), listener );
			const frontendState = frontend.step( state.session, now, frontendReadiness );
			const phase = frontendState.phase;
			publication.settle( phase );
			presentScene( frontendState );
			// World presentation outlives its socket; logout/bootstrap owns teardown.
			const worldPresented = phase === "world" || state.session?.phase === "world";
			audio.world(
				worldPresented ? presentation.gameplay()?.pose ?? null : null,
				presentation.gameplay()?.worldClock,
				clock.timeMs(),
				presentation.gameplay()?.musicMode ?? 0
			);
			characters.receiveFeedback( presentation.takeFeedback(), presentation.entities() );
			markStage( "input-state-frontend" );
			world.pumpCameraScripts( now );
			presentation.step( clock.timeMs() );
			prepareCharacters( now, worldPresented );
			const gameplay = presentation.gameplay();
			const rows = presentation.entities();
			const crowdFrame = crowd.frame(
				now,
				visible && phase === "world" && entry.sent() &&
					!uiStage.loadingVisible() && !!gameplay?.pose && !gameplay.moving &&
					!gameplay.pendingMoves && !gameplay.movementTurnRate && !gameplay.castPrediction,
				rows.length,
				gameplay?.localGid ?? 0,
				gameplay?.targetPending || gameplay?.target || 0,
				gameplay?.pose?.regionId ?? 0,
				uiStepped
			);
			if ( crowdFrame !== "reuse" ) {
				characters.step(
					rows,
					gameplay,
					now / MS_PER_SECOND,
					clock.timeMs(),
					input.camera()?.pitch,
					dockActive( phase ) ? state.session?.characters ?? [] : undefined,
					creationPreview( phase ) ? frontendState.creation : null,
					creationStage( phase ),
					uiEvents.effectDetail(),
					worldPresented && input.blindHeld(),
					state.session?.nativeServerName,
					uiEvents.normalFortressClothes(),
					{
						jobSuitHidesArmor: state.session?.jobSuitHidesArmor === true,
						moonlitThiefSuit: state.session?.moonlitThiefSuit === true
					},
					crowdFrame === "stage" && !!characters.completeStaged
				);
			}
			markStage( "character-presentation" );
			presentWorldState( worldPresented );
			const cameraFollow = characters.cameraTarget();
			trace.step( now, visible, cameraFollow, presentation.gameplay() );
			world.setFreeCameraKeys( keys.freeCameraKeys() );
			world.step(
				streamsWorld( phase ) ? presentation.gameplay()?.pose ?? null : null,
				input.camera( cameraYaw( cameraFollow ) ),
				cameraFollow,
				presentation.gameplay()?.navigationBlock,
				now,
				characters.takeCameraScripts()
			);
			const visibleAgain = platform.visibilityReturned(), onlineAgain = platform.connectionReturned();
			stepNavigation( now, worldPresented, visibleAgain );
			prepareAudio( phase, worldPresented );
			entry.assess();
			const stall = entry.sent() ? null : entry.stall( now, visible && !visibleAgain, assets.progress() );
			if ( stall ) {
				sessions.send( {
					kind: "client-report",
					incidentKind: "degraded",
					code: "world_entry_stalled",
					message: stall
				} );
			}
			markStage( "world-stream" );
			const planning = drawDue && crowdFrame === "reuse";
			const busy = crowdFrame === "stage" || (crowdFrame === "reuse" && (completed || planning || uploading));
			uploading = planning;
			uiStepped = uiStage.step( now, uiStepKey( phase, visibleAgain ), frontendState, worldPresented, busy );
			drawDue = !!completed && crowdFrame === "reuse";
			entry.release( state.session?.phase === "world" );
			sessionPhase.step( now, visibleAgain, onlineAgain );
			markStage( "ui" );
			renderer.setDamageText( characters.damageText() );
			// Hidden maintenance still acknowledges every ordered publication,
			// but cannot display a frame, so it skips GPU preparation, except
			// while a load waits on scene admission: the world entry (0x3012
			// game-ready waits on it) or a frontend loading phase.
			// hidden-render.ts has the native trace (A0F430, A11650, 728E10).
			const admitting = hiddenFrameRenders( phase, state.session?.phase, entry.sent() );
			const rendered = visible || admitting ?
				renderer.frame(
					platform.readViewport(),
					now / MS_PER_SECOND,
					frameId,
					frameProbe(),
					completed && crowdFrame === "reuse" ? "stage" : planning ? "plan" : crowdFrame
				) :
				undefined;
			if ( rendered ) {
				// The awaited readback is not frame CPU time (frame-work.ts).
				frameWork.suspend();
				await rendered;
				frameWork.resume();
			} else if ( !visible ) {
				// BUG-070: without a frame the release half of retirement never
				// ran, so a hidden tab kept retired scenes, draws and texture
				// sources alive without bound until it was shown again.
				renderer.maintenance?.();
			}
			if ( lifetime.disposed() ) return;
			markStage( "render-preparation-submit" );
			renderer.setTeleportGates( worldPresented ? presentation.entities() : [] );
			hover.step( now, visible, phase );
			markStage( "hover" );
			const soundListener = renderer.audioListener();
			audio.step(
				now / MS_PER_SECOND,
				soundListener?.position ?? (listener ? worldAudioPosition( listener ) : [ 0, 0, 0 ]),
				soundListener ?? undefined
			);
			markStage( "audio" );
			if ( renderer.phase() === "failed" ) {
				rendererFailed();
				return;
			}
			// Completion spacing measures game throughput. Only the compositor
			// knows which of these frames made it to the display.
			const cpuMs = frameWork.cpuMs();
			const finished = performance.now();
			if ( visible ) recordBenchFrame( finished );
			telemetry.record( now, cpuMs, visible ? finished : undefined );
			frameWork.recordCpu( cpuMs );
			frameProbe()?.characterCount( "cpu-ms", cpuMs );
			frameProbe()?.characterCount( "cosmetic-level", frameWork.level() );
			telemetry.publish( now, frameId );
			status.step( now, frontendState );
			frameProbe()?.end();
			lifetime.frameRequested( requestAnimationFrame( displayFrame ) );
			hiddenFrame( frameToken, now );
		} catch ( error ) {
			runtimeFailed( `Runtime failed: ${String( error )}`, error );
		}
	}

	/*
	================
	hiddenFrame

	A hidden document gets no animation frames. While hidden, a worker
	delivery at least HIDDEN_FRAME_MS after the last frame runs the next
	one instead. A visible document waits for its RAF unless none came
	STARVED_FRAME_MS after the last frame finished, or every one found the
	GPU's queue full (frame-queue.ts): a window the browser stopped drawing
	without hiding it, which then runs at the hidden pace until a RAF
	arrives again. The native client keeps updating while it
	draws nothing (A0F430), so loading finishes either way. The frame
	token retires this waiter once either path has run a frame.
	================
	*/
	function hiddenFrame( token: number, lastFrameAt: number, finishedAt = performance.now() ): void {
		simulation.delivery().then( () => {
			if ( lifetime.disposed() || token !== frameToken ) return;
			const now = performance.now();
			const hidden = globalThis.document?.visibilityState === "hidden";
			const due = hidden || starved ?
				now - lastFrameAt >= HIDDEN_FRAME_MS :
				now - finishedAt >= STARVED_FRAME_MS;
			if ( !due ) {
				hiddenFrame( token, lastFrameAt, finishedAt );
				return;
			}
			if ( !hidden ) starved = true;
			cancelAnimationFrame( lifetime.pendingFrame() );
			displayFrame( now, true );
		} );
	}

	lifetime.frameRequested( requestAnimationFrame( displayFrame ) );
	hiddenFrame( frameToken, performance.now() );
	return { loadingVisible: () => uiStage.loadingVisible() };
}
