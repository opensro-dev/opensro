/*
===========================================================================

runtime.ts - the client runtime: owners, frame loop and session flow

Creates every runtime owner (assets, platform, simulation host, world,
characters, audio, UI, renderer), wires them through the runtime's own
stages, and runs the frame loop in a fixed stage order. When the world
first becomes ready it starts the background install of the combat
presentation set (assets/worker/install.ts).

The stages each own one concern and reach the owners through ports this
file builds:

- runtime-session-commands.ts: commands on their way to the session
- runtime-ui-events.ts: where an interface event goes
- runtime-keys.ts, runtime-world-input.ts, runtime-hover.ts: the keyboard,
  a press on the scene, the pointer over it
- runtime-world-publication.ts, runtime-simulation-clock.ts: what the
  worker publishes
- runtime-selection.ts, runtime-sound-cues.ts, runtime-movement-trace.ts:
  per-frame presentation the frame hands on
- runtime-world-entry.ts, runtime-ui-stage.ts, runtime-session-phase.ts:
  readiness, the interface and loading screen, the session's phase
- runtime-telemetry.ts, runtime-status.ts, runtime-incidents.ts,
  runtime-report-context.ts: measurement, standing errors, incidents and
  bug reports

The frame keeps the calls whose order the execution contract checks, and
its one awaited readback (the sealed frame barrier).

===========================================================================
*/

import { nativeHeadingYaw } from "@/engine/foundation/math/angles";
import { createRuntimeErrors } from "./runtime-errors";
import { createIncidents, type IncidentFacts } from "./runtime-incidents";
import { createSessionCommands } from "./runtime-session-commands";
import { createUiEvents } from "./runtime-ui-events";
import { createRuntimeKeys } from "./runtime-keys";
import { createWorldInput } from "./runtime-world-input";
import { createHover } from "./runtime-hover";
import { createWorldPublication } from "./runtime-world-publication";
import { createSimulationClock } from "./runtime-simulation-clock";
import { createSelection } from "./runtime-selection";
import { createSoundCues } from "./runtime-sound-cues";
import { createMovementTrace } from "./runtime-movement-trace";
import { createWorldEntry } from "./runtime-world-entry";
import { createUiStage } from "./runtime-ui-stage";
import { createSessionPhase } from "./runtime-session-phase";
import { createTelemetry } from "./runtime-telemetry";
import { createStatus } from "./runtime-status";
import { createReportContext } from "./runtime-report-context";
import { creationPreview, creationStage, dockActive, streamsWorld, titleMusic } from "./runtime-phases";
import { createPresentationRandom } from "./random/random";
import { createNativeCadence } from "@/engine/foundation/rendering/native-cadence";
import { isDeviceCreationRefusal } from "@/engine/foundation/rendering/device-recovery";
import { sampleWorldClock } from "@/engine/foundation/gameplay/world-clock";
import type { UniqueNotifySettings } from "@/engine/foundation/gameplay/unique-status";
import { createNavigationStream } from "./navigation/navigation";
import { createFrontend, type FrontendReadiness } from "./frontend/frontend";
import { createUi } from "./ui/ui";
import { createAudio } from "./audio/audio";
import { createCharacterPresentation } from "./characters/characters";
import { creationProtectorFloor } from "@/engine/foundation/ui/character-create";
import { createWorldStream } from "./world/world";
import { createPresentation } from "./presentation/presentation";
import type { SessionState } from "@/engine/contracts/session";
import { createAssets } from "./assets/assets";
import { createReleaseWatch, releaseNotice } from "./release/release-watch";
import { createInput } from "./input/input";
import { createPlatform } from "./platform/platform";
import { chatHistoryScope } from "@/engine/foundation/gameplay/chat-history";
import { createBuildInfo } from "./build-info/build-info";
import { createBugReport, diagnosticActors } from "./bug-report/bug-report";
import { UNCAUGHT_ERROR_CODE } from "@/engine/contracts/network";
import { frameProbe } from "./frame-probes";
import { createFrameWork } from "./frame-work";
import { hiddenFrameRenders } from "@/engine/foundation/rendering/hidden-render";
import { createFramePacing } from "./frame-pacing";
import { createRenderer } from "./renderer/renderer";
import { createSimulationHost } from "./simulation/host";
import {
	createLocalMover,
	moverFrame,
	moverPredicts,
	moverWorldOf,
	predictApproachWalk,
	predictGoalWalk
} from "./movement/local-mover";
import type { Pose } from "@/engine/contracts/gameplay";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import type { RuntimeControl, RuntimeDiagnostics } from "@/engine/contracts/runtime";
import type { UiEvent, UiSemantics } from "@/engine/contracts/ui";
import type { SessionCommand } from "@/engine/contracts/session";
import type { WorldClickInput } from "@/engine/contracts/input";
import { worldAudioPosition } from "@/engine/foundation/world/world-space";
import { activeWorldLayers } from "@/engine/foundation/world/world-layers";

// The build's ordered background install list (buildBackgroundInstallAsset.mjs).
const BACKGROUND_INSTALL_LIST = "/assets/delivery/background-install.json";
// The live page a release check compares against (release-watch.ts).
const RELEASE_PAGE = "/play";
// A hidden tab gets no animation frames. Native keeps its game loop running
// while minimized; this port keeps consuming the world journal (which fails
// the session when unacknowledged) at this pace, driven by worker messages.
const HIDDEN_FRAME_MS = 100;
// A visible window the compositor stopped drawing (occluded, off-screen)
// gets no animation frames either, without being reported hidden. A frame
// this long overdue after the last one finished is starved, not slow: even a
// throttled display callback arrives several times a second.
const STARVED_FRAME_MS = 250;
// The resource families behind the loading screen whose standing error is
// also filed as a client incident (#2337).
const INCIDENT_SOURCES: ReadonlySet<string> = new Set( [ "Frontend", "Characters", "Audio", "Interface", "Assets" ] );
// #4882: a device the browser refuses to create survives a tab reload (the
// GPU process keeps it), so the report names the one cure.
const DEVICE_REFUSAL_REMEDY = " Fully close and reopen your browser — reloading this tab is not enough.";
// Weather the world shows when the server published none.
const CLEAR_WEATHER = { mode: 1, amount: 0 } as const;
// The renderer and audio clocks count seconds; the frame clock milliseconds.
const MS_PER_SECOND = 1000;
// 698962 / 687A88: a CICATStruct whose state word (+0x764) is destroyed
// (bit 1) or opened (bit 2) is no world pick: the click walks instead, and
// the hover clears its hover mark (+0xE8), so its name shows only in range.
const STRUCTURE_CLICK_THROUGH_STATE = 3;

/*
================
createLifetime

Every owner the runtime created, disposed in reverse order, and the
pending animation frame.
================
*/
function createLifetime() {
	type Cleanup = { dispose(): void; previous: Cleanup | null; };
	let cleanups: Cleanup | null = null, disposed = false, raf = 0;

	/*
	================
	dispose

	Disposes every owner, newest first; every failure is collected and
	thrown together once all have run.
	================
	*/
	function dispose(): void {
		if ( disposed ) return;
		disposed = true;
		const errors: unknown[] = [];
		try {
			cancelAnimationFrame( raf );
		} catch ( error ) {
			errors.push( error );
		}
		for ( let cleanup = cleanups; cleanup; cleanup = cleanups ) {
			cleanups = cleanup.previous;
			try {
				cleanup.dispose();
			} catch ( error ) {
				errors.push( error );
			}
		}
		if ( errors.length ) throw new AggregateError( errors, "Runtime cleanup failed" );
	}

	return {
		/*
		================
		own

		An owner the runtime disposes with itself.
		================
		*/
		own<T extends { dispose(): void; }>( owner: T ): T {
			cleanups = { dispose: () => owner.dispose(), previous: cleanups };
			return owner;
		},
		dispose,
		disposed: () => disposed,
		/*
		================
		frameRequested

		The animation frame the next frame waits on.
		================
		*/
		frameRequested( id: number ) {
			raf = id;
		},
		pendingFrame: () => raf
	};
}

type Lifetime = ReturnType<typeof createLifetime>;

/*
================
RuntimeStart
================
*/
type RuntimeStart = {
	readonly canvas: HTMLCanvasElement;
	readonly status: HTMLOutputElement;
	readonly presentationSeed: number;
	readonly diagnostics: RuntimeDiagnostics;
};

/*
================
startRuntime
================
*/
export function startRuntime(
	canvas: HTMLCanvasElement,
	status: HTMLOutputElement,
	presentationSeed = Math.trunc( performance.now() ) >>> 0,
	diagnostics: RuntimeDiagnostics = {}
): RuntimeControl {
	const lifetime = createLifetime();
	try {
		return composeRuntime( { canvas, status, presentationSeed, diagnostics }, lifetime );
	} catch ( error ) {
		disposeAfterFailure( lifetime, error );
		throw error;
	}
}

/*
================
disposeAfterFailure

A startup that threw disposes what it had created; a cleanup that fails
too is thrown with the startup's error.
================
*/
function disposeAfterFailure( lifetime: Lifetime, error: unknown ) {
	try {
		lifetime.dispose();
	} catch ( cleanupError ) {
		throw new AggregateError( [ error, cleanupError ], "Runtime startup and cleanup failed" );
	}
}

/*
================
composeRuntime
================
*/
function composeRuntime( start: RuntimeStart, lifetime: Lifetime ): RuntimeControl {
	const canvas = start.canvas, diagnostics = start.diagnostics, own = lifetime.own, dispose = lifetime.dispose;
	const origin = new URL( "/", import.meta.url ).href;
	let frameToken = 0, frameId = 0;
	// The display stopped asking for frames while the document stays visible.
	let starved = false;
	let sessionState: SessionState | null = null;
	// The interface steps at the native frame rate, or at once after an
	// interface event or a viewport or phase change (native-cadence.ts).
	// Declared first: an interface event may arrive during setup.
	const uiCadence = createNativeCadence();
	const random = createPresentationRandom( start.presentationSeed );
	const incidents = createIncidents( {
		file: report => sessions.send( report ),
		facts: source => incidentFacts( source ),
		renderer: {
			error: () => renderer.error(),
			errorStack: () => renderer.errorStack(),
			adapterFacts: () => renderer.adapterFacts()
		}
	} );
	const runtimeErrors = createRuntimeErrors( ( source, error ) => {
		const message = `${source}: ${error}`;
		console.error( "[SRO runtime] " + message );
		bugReport.note( message );
		ui.runtimeError( message );
		// The resource families behind the loading screen file the same
		// failure as a client incident, under a code that names its cause
		// (runtime-incidents.ts).
		if ( INCIDENT_SOURCES.has( source ) ) incidents.runtime( source, error, message );
	} );
	const presentation = own( createPresentation() );
	const assets = own( createAssets() );
	const audio = own( createAudio( assets, origin, random, Math.trunc( performance.now() ) >>> 0 ) );
	const input = createInput( event => keys.input( event ) );
	const frameWork = createFrameWork();
	const framePacing = createFramePacing();
	const simulation = own( createSimulationHost() );
	// Port-only, not native (#1440; owner 2026-11-21: the default, no
	// row): the local player's ground-click walk stepped on the main thread.
	const localMover = createLocalMover();
	// Port-only, not native: a Magic POP summon flower waits for its
	// ground click. The worker owns the arm and double-click guard and
	// publishes the arm in the gameplay state; this owner only draws the
	// placement cursor, forwards clicks (never selecting an entity), and
	// cancels on Escape or the secondary button. A fortress ground item
	// (siege-tablet.ts) arms the same way (runtime-world-input.ts).
	const placementArmed = () => {
		const game = presentation.gameplay();
		return game?.summonFlowerPlacement != null || game?.siegeGroundPlacement != null;
	};
	// The world click and the hover share one pick rule: a destroyed or
	// opened fortress structure is no pick (STRUCTURE_CLICK_THROUGH_STATE).
	const worldPick = ( gid: number | null ) => {
		const hit = gid === null ? undefined : presentation.read( gid );
		return hit?.kind === "structure" && ((hit.structureState ?? 0) & STRUCTURE_CLICK_THROUGH_STATE) !== 0 ?
			null :
			gid;
	};
	const renderer = own( createRenderer( canvas, random, audio.enqueue, diagnostics ) );
	// Port-only: the asset owner learns the device's texture features once,
	// to serve re-encoded textures where BC is missing (texture-variants.ts).
	void renderer.textureFeatures().then( features => assets.textureFeatures( features ) );
	const frontend = own(
		createFrontend(
			assets,
			renderer,
			origin,
			command => simulation.session( command ),
			() => audio.uiSound( "message" )
		)
	);
	// What the frontend's loading screens wait on beyond its own stage
	// (frontend.ts FrontendReadiness): built once, read every step.
	const frontendReadiness: FrontendReadiness = {
		dock: () => characters.dockReady(),
		creation: () => characters.previewReady(),
		art: ( phase, generation ) => ui.frontendArtReady( phase, generation )
	};
	const sessions = createSessionCommands( {
		session: command => simulation.session( command ),
		startEntry: () => frontend.start(),
		chatHistory: character => platform.chatHistory( chatHistoryScope( sessionState?.divisionId ?? "", character ) ),
		markTabCharacter: name => platform.saveTabCharacter( name ),
		groundAtPointer: () => groundAtPointer(),
		altHeld: () => input.altHeld(),
		predictGoal: ( seq, destination ) => predictGoal( seq, destination )
	} );
	const uiEvents = createUiEvents( {
		setFrameLimit: limit => {
			framePacing.setFrameLimit( limit );
			frameWork.setFrameLimit( framePacing.frameLimit() );
		},
		videoOptions: value => renderer.videoOptions( value ),
		mouseMode: mode => input.mouseMode( mode ),
		dropNameBinding: key => input.dropNameBinding( key ),
		blindBinding: key => input.blindBinding( key ),
		sight: value => input.sight( value ),
		rendererExperimental: value => renderer.experimentalVideo( value ),
		hdTextures: enabled => assets.hdTextures( enabled ),
		zoomRail: capped => input.zoomRail( capped ),
		dungeonFootsteps: enabled => world.dungeonFootsteps( enabled ),
		wholeGameInstall: enabled => assets.wholeGameInstall( enabled ),
		otherPlayerEffects: value => characters.otherPlayerEffects( value ),
		audioOptions: value => audio.options( value ),
		gameOptions: value => characters.options( value ),
		session: command => simulation.session( command ),
		retryWorld: () => retryWorld(),
		flowerArmed: () => placementArmed(),
		uiClick: () => audio.uiClick(),
		reveal: () => frontend.reveal(),
		create: () => frontend.create(),
		leave: () => frontend.leave(),
		chooseRace: race => chooseRace( race ),
		creationAction: ( id, value ) => frontend.creationAction( id, value ),
		back: () => frontend.back(),
		deselect: () => frontend.deselect(),
		dialogAction: id => frontend.dialogAction( id ),
		select: name => frontend.select( name ),
		forward: event => {
			ui.event( event );
			uiCadence.reset();
		}
	} );
	// Hosted deployments route /api to Agent. A build-time override supports a
	// separate same-site API origin; query overrides are restricted to development.
	const apiBase = new URL(
		(import.meta.env.DEV ? new URLSearchParams( location.search ).get( "apiBase" ) : null) ||
			import.meta.env.VITE_AGENT_API_BASE || "/api",
		location.origin
	).href.replace( /\/$/, "" );
	const buildInfo = own(
		createBuildInfo( apiBase, import.meta.env.SRO_CLIENT_REVISION, import.meta.env.SRO_CLIENT_SUBJECT )
	);
	const reportContext = createReportContext( {
		session: () => sessionState,
		gameplay: () => presentation.gameplay(),
		read: gid => presentation.read( gid ),
		runningEntry: () => platform.runningEntry(),
		file: command => simulation.session( command )
	} );
	const bugReport = own(
		createBugReport( {
			canvas,
			apiBase,
			// The reporter's filing lane (#4109): the composed report goes to
			// the session owner as a command, and the reporter's wait reads
			// the answer from the session state the host publishes.
			session: {
				file: parts => reportContext.file( parts ),
				wake: () => simulation.delivery(),
				failed: () => simulation.error() !== null
			},
			gpu: () => renderer.adapterFacts(),
			gpuAllocations: () => renderer.gpuAllocations(),
			renderer: () => renderer.startState(),
			network: () => simulation.netJournal(),
			assets: () => assets.snapshot?.(),
			// An uncaught error never reached an incident, only a bug
			// report the player had to file, so the stack overflow of
			// #3684 stayed unlocated for a week (#3425): the first throw
			// of each distinct failure files one, redacted (journal.ts
			// uncaughtFailure), with its own frames as the stack. The
			// journal hands over only failures of ours; a proven foreign
			// one (an extension's code) files nothing.
			firstError: failure =>
				sessions.send( {
					kind: "client-report",
					incidentKind: "runtime",
					code: UNCAUGHT_ERROR_CODE,
					message: failure.message,
					stack: failure.frames.join( "\n" ) || undefined
				} ),
			context: () => reportContext.context(),
			sound: () => audio.captureAudio(),
			state: () => {
				const gameplay = presentation.gameplay();
				return {
					session: sessionState,
					gameplay,
					target: gameplay?.target ? presentation.read( gameplay.target ) : undefined,
					entities: presentation.entities().length,
					actors: () => diagnosticActors( presentation.entities(), gameplay?.pose )
				};
			}
		} )
	);
	const ui = own(
		createUi( {
			assets,
			commands: sessionCommand,
			publish: renderer.setUi,
			texture: renderer.setUiTexture,
			base: origin,
			apiBase,
			clickSound: audio.uiClick,
			sound: audio.uiSound,
			loadingVariant: () => random.range( 1, 3 ),
			chooseTip: count => random.range( 0, count ),
			saveOptions: value => platform.saveGameOptions( value ),
			audioPreference: ( value, commit ) => {
				audio.options( value );
				if ( commit ) platform.saveAudioOptions( value );
			},
			saveSight: value => platform.saveSightMode( value ),
			saveBindings: value => platform.saveInputOptions( value ),
			saveVideo: value => platform.saveVideoOptions( value ),
			saveBlocks: value => platform.saveChatBlocks( value ),
			saveQuickslots: value => platform.saveQuickslotOptions( value ),
			// Port-only, not native (v1.696 interface, #5118): scope at the time of each request.
			loadV1696Quickslots: (): unknown =>
				platform.v1696Quickslots(
					chatHistoryScope( sessionState?.divisionId ?? "", sessionState?.character ?? "" )
				),
			saveV1696Quickslots: value =>
				platform.saveV1696Quickslots(
					chatHistoryScope( sessionState?.divisionId ?? "", sessionState?.character ?? "" ),
					value
				),
			// Port-only, not native (v1.696 interface, #5118): second-bar keys.
			claimAltDigits: on => platform.claimAltDigits( on ),
			extensions: {
				bugReport,
				setRenderMode: ( mode, enabled ) => renderer.setWorldRenderMode( mode, enabled ),
				setWorldFieldOfView: degrees => world.setFieldOfView( degrees ),
				setCameraZoomRail: capped => input.zoomRail( capped ),
				setFreeCamera: free => {
					keys.setFreeCamera( free );
					world.setFreeCamera( free );
				},
				setFreeCameraSpeed: speed => world.setFreeCameraSpeed( speed ),
				setCameraCollision: collision => world.setCameraCollision( collision ),
				setCameraWaypoints: keyframes => world.setCameraWaypoints( keyframes ),
				setCameraPlaying: playing => world.setCameraPlaying( playing ),
				setCursorVisible: visible => platform.setCursorVisible( visible ),
				setDamageNumbers: shown => characters.setDamageNumbers( shown ),
				saveCameraWaypoints: text => platform.saveCameraWaypoints( text ),
				pickCrestImage: (): Promise<Uint8Array | null> => platform.pickCrestImage(),
				playSoundByName: name => audio.playByName( name ),
				saveExperimental: value => platform.saveExperimentalOptions( value ),
				saveWindowPositions: value => platform.saveWindowPositions( value ),
				uniqueNotifyBook: (): Readonly<Record<string, UniqueNotifySettings>> => platform.uniqueNotifyBook(),
				saveUniqueNotify: ( character: string, value: UniqueNotifySettings ): void =>
					platform.saveUniqueNotify( character, value )
			}
		} )
	);
	const keys = createRuntimeKeys( {
		arrowKey: ( key, down ) =>
			simulation.session( { kind: "gameplay", command: { kind: "arrow-key", key, down } } ),
		drawnLocal: () => drawnLocal(),
		walk: ( seq, down, drawn, now ) => localMover.arrow( seq, down, drawn, now, moverWorld() ),
		turn: ( seq, rate, drawn, now ) => localMover.turn( seq, rate, drawn, now, moverWorld() ),
		ready: () => {
			const game = presentation.gameplay();
			return inWorld() && !!game?.localGid && !!game.pose;
		}
	} );
	const worldInput = createWorldInput( {
		frontendPhase: () => frontend.snapshot().phase,
		sessionPhase: () => sessionState?.phase,
		isRace: () => frontend.isRace(),
		isDock: () => frontend.isDock(),
		pickRace: ( x, y ) => renderer.pickFrontendRace( x, y ),
		chooseRace: race => chooseRace( race ),
		dockCharacters: () => sessionState?.characters ?? [],
		pickDockCharacter: ( x, y, ids ) => renderer.pickFrontendCharacter( x, y, ids ),
		selectCharacter: name => frontend.select( name ),
		gameplay: () => presentation.gameplay(),
		read: gid => presentation.read( gid ),
		pickEntity: ( x, y, local, dead ) => worldPick( renderer.pickEntity( x, y, local, input.blindHeld(), dead ) ),
		pickGround: ( x, y ) => renderer.pickGround( x, y ),
		command: command => simulation.session( { kind: "gameplay", command } ),
		uiEvent: event => {
			ui.event( event );
			uiCadence.reset();
		},
		drawnPose: gid => characters.drawnPose( gid ),
		approach: ( seq, entity, drawn, now, gateOpen ) =>
			predictApproachWalk( localMover, { seq, entity, drawn, now, gateOpen }, moverWorld() ),
		walk: ( seq, query, drawn, now ) => localMover.click( { seq, query, drawn, now }, moverWorld() )
	} );
	const hover = createHover( {
		enabled: () => diagnostics.hoverPicking !== false,
		localGid: () => presentation.gameplay()?.localGid,
		orbiting: () => input.orbiting(),
		viewport: () => platform.readUiViewport(),
		uiBlocks: ( x, y ) => ui.blocks( x, y ),
		pick: ( x, y, local ) => worldPick( renderer.pickEntity( x, y, local, input.blindHeld() ) ),
		read: gid => presentation.read( gid ),
		uiCursor: () => ui.cursor(),
		altHeld: () => input.altHeld(),
		flowerArmed: () => placementArmed(),
		presentCursor: cursor => platform.presentWorldCursor( cursor ),
		pointerMoved: point => frontend.pointer( point )
	} );
	const world = own( createWorldStream( assets, renderer, origin, random ) );
	const navigation = own(
		createNavigationStream(
			assets,
			command => simulation.session( { kind: "gameplay", command } ),
			origin
		)
	);
	const clock = createSimulationClock( {
		origin: ( epochMs, frameMs ) => {
			bugReport.movementClock( epochMs );
			characters.simulationOrigin( frameMs );
		}
	} );
	const characters = own(
		createCharacterPresentation( {
			assets,
			renderer,
			origin,
			play: audio.enqueue,
			random,
			soundSurface: world.soundSurface,
			health: presentation,
			soundEnabled: audio.effectsEnabled
		} )
	);
	// Platform installation publishes saved preferences synchronously. Install
	// it after every recipient exists, before accepting browser input.
	const platform = own(
		createPlatform(
			canvas,
			start.status,
			dispose,
			input.accept,
			audio.unlock,
			uiEvent,
			ui.blocks,
			worldClick,
			point => hover.pointer( point ),
			placementArmed,
			worldPlayerMenu
		)
	);
	platform.setMovementDump( bugReport.dumpMovement );
	platform.setAssetDump( () => ({ assets: assets.snapshot?.(), audio: audio.snapshot() }) );
	// This tab's last-entered character, for the session's restore
	// gate (#5496): offered before browser input is accepted, so it
	// precedes any title command this page will send.
	simulation.session( { kind: "tab-character", name: platform.tabCharacter() } );
	// Offers a refresh once a newer client release is live (release-watch.ts).
	const releaseWatch = own(
		createReleaseWatch( assets, new URL( RELEASE_PAGE, location.origin ).href, platform.runningEntry() )
	);
	const publication = createWorldPublication( {
		apply: batch => presentation.apply( batch ),
		frontendPhase: () => frontend.snapshot().phase,
		resetWorld: () => resetWorld(),
		lifecycle: events => characters.receiveLifecycle( events ),
		movement: record => bugReport.movement( record ),
		localGid: () => presentation.gameplay()?.localGid,
		ack: sequence => simulation.ackWorld( sequence ),
		chatLines: () => presentation.gameplay()?.chat?.lines,
		chatScope: () =>
			sessionState?.phase === "world" && sessionState.character ?
				chatHistoryScope( sessionState.divisionId ?? "", sessionState.character ) :
				null,
		saveChat: ( scope, lines ) => platform.saveChatHistory( scope, lines )
	} );
	const selection = createSelection( {
		gameplay: () => presentation.gameplay(),
		read: gid => presentation.read( gid ),
		roomHides: ( room, block ) => renderer.dungeonBlockHides?.( room, block ) === true,
		blindHeld: () => input.blindHeld(),
		companionsBlind: () => renderer.vHidesCompanions?.() === true
	} );
	const sounds = createSoundCues( {
		buffEnded: ( at, position ) => audio.buffEnded( at, position ),
		item: ( cue, at ) => audio.nativeItem( cue, at ),
		ui: ( handle, at, position ) => audio.nativeUi( handle, at, position )
	} );
	const trace = createMovementTrace( {
		lastFrameAt: () => telemetry.lastFrameAt(),
		workerDebtMs: () => clock.debtMs(),
		simulationTimeMs: () => clock.timeMs(),
		journal: record => bugReport.movement( record ),
		probing: () => frameProbe()?.movement !== undefined,
		probe: sample => frameProbe()?.movement?.( sample )
	} );
	const entry = createWorldEntry( {
		streamReady: () => world.ready(),
		worldStats: () => renderer.worldStats(),
		localReady: () => characters.ready( presentation.gameplay()?.localGid ?? 0 ),
		navReady: () => navigation.phase() === "ready",
		audioReady: () => audio.ready(),
		baselineReady: () => characters.entryReady() && ui.entryReady(),
		inWorld: () => sessionState?.phase === "world" && !!presentation.gameplay()?.localGid,
		progress: () => world.progress(),
		frontendReady: () => frontend.worldReady(),
		gameReady: () =>
			simulation.session( { kind: "world-ready", travelRevision: presentation.travel()?.revision ?? 0 } ),
		install: () => assets.install( new URL( BACKGROUND_INSTALL_LIST, location.origin ).href )
	} );
	const uiStage = createUiStage( {
		step: ( now, frontendState, worldPresented ) => uiStep( now, frontendState, worldPresented ),
		present: semantics => platform.presentUi( semantics ),
		presentLoading: state => platform.presentLoading( state ),
		progress: () => assets.progress(),
		// A refused release protocol names its remedy (the session's error).
		outdated: () => sessionState?.releaseOutdated === true ? sessionState.error : undefined
	}, uiCadence );
	const sessionPhase = createSessionPhase( {
		phase: () => sessionState?.phase,
		refused: () => sessionState?.releaseOutdated === true,
		keepAwake: active => platform.setKeepAwake( active ),
		retryTransient: () => {
			world.retryTransient();
			navigation.retryTransient();
		},
		release: ( now, triggered, refused ) => {
			releaseWatch.step( now, triggered, refused );
			platform.presentUpdate( releaseNotice( releaseWatch.newerAvailable(), refused ) );
		}
	} );
	const telemetry = createTelemetry( {
		overload: () => frameWork.stats(),
		gpuTiming: () => renderer.gpuTiming(),
		gpuWork: () => renderer.gpuWork(),
		characters: () => renderer.characterStats(),
		visibleGroups: () => renderer.worldStats().visibleGroups,
		pingMs: () => sessionState?.phase === "world" ? sessionState.pingMs : null,
		build: now => buildInfo.readout( now, platform.diagnosticsActive(), sessionState?.phase ),
		present: sample => platform.presentTelemetry( sample )
	}, diagnostics.stages === true );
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
		sessionPhase: () => sessionState?.phase,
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
	const drawnLocal = () => characters.drawnPose( presentation.gameplay()?.localGid ?? 0 );

	/*
	================
	sessionCommand

	The lanes the owners hold, named as the execution contract grants them.
	================
	*/
	function sessionCommand( command: SessionCommand ) {
		sessions.send( command );
	}

	/*
	================
	uiEvent
	================
	*/
	function uiEvent( event: UiEvent ) {
		uiEvents.event( event );
	}

	/*
	================
	worldClick
	================
	*/
	function worldClick( x: number, y: number, click?: WorldClickInput ) {
		worldInput.click( x, y, click );
	}

	/*
	================
	worldPlayerMenu
	================
	*/
	function worldPlayerMenu( x: number, y: number, uiX: number, uiY: number ) {
		worldInput.playerMenu( x, y, uiX, uiY );
	}

	/*
	================
	incidentFacts

	The owner behind each source that keeps facts about its failure.
	================
	*/
	function incidentFacts( source: string ): IncidentFacts | null | undefined {
		switch ( source ) {
			case "Characters":
				return characters.failure?.();
			case "Audio":
				return audio.failure?.();
			case "Interface":
				return ui.resourceFailure?.();
			case "Frontend":
				return frontend.failure?.();
		}
		return null;
	}

	/*
	================
	inWorld
	================
	*/
	function inWorld(): boolean {
		return frontend.snapshot().phase === "world" && sessionState?.phase === "world";
	}

	/*
	================
	chooseRace

	Opens creation for a race with the login shard's protector floor
	(GameConfig +0x129, 72C780/7302B0).
	================
	*/
	function chooseRace( race: 0 | 1 ) {
		frontend.race( race, creationProtectorFloor( characters.uncensored( sessionState?.nativeServerName ) ) );
	}

	/*
	================
	groundAtPointer

	The ground under the pointer, for a skill aimed at it.
	================
	*/
	function groundAtPointer() {
		const pointer = hover.pointerAt();
		return pointer ? renderer.pickGround( pointer[0], pointer[1] ) : null;
	}

	/*
	================
	moverWorld
	================
	*/
	function moverWorld() {
		return moverWorldOf( presentation.gameplay(), clock.originMs(), navigation.view() );
	}

	/*
	================
	predictGoal
	================
	*/
	function predictGoal( seq: number, destination: Pose ) {
		const game = presentation.gameplay();
		const drawn = game ? characters.drawnPose( game.localGid ) : undefined;
		predictGoalWalk( localMover, { seq, destination, drawn, now: performance.now() }, moverWorld() );
	}

	/*
	================
	retryWorld
	================
	*/
	function retryWorld() {
		world.retry();
		navigation.retry();
	}

	/*
	================
	resetWorld

	Every world owner starts over, and the next entry is released again.
	================
	*/
	function resetWorld() {
		world.reset();
		navigation.reset();
		characters.reset();
		localMover.reset();
		audio.reset();
		entry.reset();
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
				session: sessionState,
				gameplay: presentation.gameplay(),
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
	uiStepKey

	What forces an immediate interface step when it changes.
	================
	*/
	function uiStepKey( phase: string, visibleAgain: boolean ): string {
		const viewport = platform.readUiViewport();
		return phase + ":" + (sessionState?.phase ?? "") + ":" + viewport.width + "x" + viewport.height + ":" +
			visibleAgain;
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
		platform.report( `Runtime failed: Input: ${inputError}` );
		dispose();
		return false;
	}

	/*
	================
	receiveSession
	================
	*/
	function receiveSession() {
		const state = simulation.pollSession();
		if ( !state ) return;
		sessionState = state;
		characters.crestSource( state.marksBase, state.crestPrefix );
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
			platform.report( `Runtime failed: World publication: ${String( error )}`, error );
			dispose();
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

	The creation preview's camera, the selection ring and the world clock.
	================
	*/
	function presentScene( frontendState: FrontendSnapshot ) {
		renderer.setCharacterPreview(
			creationPreview( frontendState.phase ) ? frontendState.creation?.camera ?? null : null
		);
		renderer.setSelectionDecal( selection.decal( frontendState.phase ) );
		renderer.setWorldClock(
			sampleWorldClock( ui.debugClockSeed( presentation.gameplay()?.worldClock, clock.timeMs() ), clock.timeMs() )
		);
	}

	/*
	================
	prepareCharacters

	The character presentation's inputs before its step: the profiler, the
	item mall's preview outfit and the local mover's frame.
	================
	*/
	function prepareCharacters( now: number, worldPresented: boolean ) {
		characters.profile( frameProbe() );
		characters.mallOutfit( worldPresented ? ui.mallPreview() : null, worldPresented ? ui.skinPreview() : null );
		const moverGid = presentation.gameplay()?.localGid ?? 0, moverState = moverWorld();
		const drawn = moverPredicts( localMover, now, moverState ) ? drawnLocal() : undefined;
		characters.ownMover(
			moverGid,
			moverFrame( localMover, now, moverState, drawn ),
			presentation.entities().find( entity => entity.gid === moverGid )?.mountedOn || undefined
		);
	}

	/*
	================
	presentWorldState

	The mall preview's state, the weather and the seasonal decoration the
	server's event groups set.
	================
	*/
	function presentWorldState( worldPresented: boolean ) {
		ui.mallPreviewState( characters.mallPreviewState() );
		const eventRain = characters.eventRain();
		renderer.setWeather(
			worldPresented ? { ...(presentation.gameplay()?.weather ?? CLEAR_WEATHER), eventRain } : null
		);
		renderer.setWorldLayers( activeWorldLayers( presentation.gameplay()?.eventGroups ) );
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
		if ( worldPresented && sessionState?.phase !== "world" ) return;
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
		const rendererError = renderer.error();
		platform.report(
			`Renderer failed: ${rendererError}` +
				(isDeviceCreationRefusal( rendererError ) ? DEVICE_REFUSAL_REMEDY : "")
		);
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
			if ( !framePacing.admit( now, visible ) ) {
				lifetime.frameRequested( requestAnimationFrame( displayFrame ) );
				return;
			}
		} catch ( error ) {
			platform.report( `Runtime failed: Input: ${String( error )}`, error );
			dispose();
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
			receiveSession();
			if ( !receiveWorld() ) return;
			clock.receive( simulation.poll() );
			if ( !simulationHealthy() ) return;
			const listener = presentation.gameplay()?.pose;
			sounds.play( presentation.takeSounds(), now, clock.timeMs(), listener );
			const frontendState = frontend.step( sessionState, now, frontendReadiness );
			const phase = frontendState.phase;
			publication.settle( phase );
			presentScene( frontendState );
			// World presentation outlives its socket; logout/bootstrap owns teardown.
			const worldPresented = phase === "world" || sessionState?.phase === "world";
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
			characters.step(
				presentation.entities(),
				presentation.gameplay(),
				now / MS_PER_SECOND,
				clock.timeMs(),
				input.camera()?.pitch,
				dockActive( phase ) ? sessionState?.characters ?? [] : undefined,
				creationPreview( phase ) ? frontendState.creation : null,
				creationStage( phase ),
				uiEvents.effectDetail(),
				worldPresented && input.blindHeld(),
				sessionState?.nativeServerName,
				uiEvents.normalFortressClothes(),
				{
					jobSuitHidesArmor: sessionState?.jobSuitHidesArmor === true,
					moonlitThiefSuit: sessionState?.moonlitThiefSuit === true
				}
			);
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
			markStage( "world-stream" );
			uiStage.step( now, uiStepKey( phase, visibleAgain ), frontendState, worldPresented );
			entry.release( sessionState?.phase === "world" );
			sessionPhase.step( now, visibleAgain, onlineAgain );
			markStage( "ui" );
			renderer.setDamageText( characters.damageText() );
			// Hidden maintenance still acknowledges every ordered publication,
			// but cannot display a frame, so it skips GPU preparation, except
			// while a load waits on scene admission: the world entry (0x3012
			// game-ready waits on it) or a frontend loading phase.
			// hidden-render.ts has the native trace (A0F430, A11650, 728E10).
			const admitting = hiddenFrameRenders( phase, sessionState?.phase, entry.sent() );
			const rendered = visible || admitting ?
				renderer.frame( platform.readViewport(), now / MS_PER_SECOND, frameId, frameProbe() ) :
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
			// The frame owner measures its own loop: RAF spacing is the presented
			// frame cost; the callback span is this runtime's share of it.
			const cpuMs = frameWork.cpuMs();
			telemetry.record( now, cpuMs );
			frameWork.recordCpu( cpuMs );
			frameProbe()?.characterCount( "cpu-ms", cpuMs );
			frameProbe()?.characterCount( "cosmetic-level", frameWork.level() );
			telemetry.publish( now, frameId );
			status.step( now, frontendState );
			frameProbe()?.end();
			lifetime.frameRequested( requestAnimationFrame( displayFrame ) );
			hiddenFrame( frameToken, now );
		} catch ( error ) {
			platform.report( `Runtime failed: ${String( error )}`, error );
			dispose();
		}
	}

	/*
	================
	hiddenFrame

	A hidden document gets no animation frames. While hidden, a worker
	delivery at least HIDDEN_FRAME_MS after the last frame runs the next
	one instead. A visible document waits for its RAF unless none came
	STARVED_FRAME_MS after the last frame finished: a window the browser
	stopped drawing without hiding it, which then runs at the hidden pace
	until a RAF arrives again. The native client keeps updating while it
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
	return {
		dispose,
		audioSnapshot: () => audio.snapshot(),
		gpuTiming: () => renderer.gpuTiming(),
		gpuWork: () => renderer.gpuWork(),
		retryWorld,
		session: command => sessions.send( command ),
		sessionState: () => sessionState,
		entity: gid => presentation.read( gid ),
		gameplay: () => presentation.gameplay(),
		entities: () => presentation.entities(),
		berserkGauge: () => characters.orbGauge(),
		characterActors: () => renderer.characterActors(),
		characterStats: () => renderer.characterStats( true ),
		worldStats: () => renderer.worldStats(),
		worldEntered: () => entry.sent() || entry.ready(),
		// The native graphic options' draw switches (graphic-options.ts), for
		// a bench that weighs what each category costs the GPU (--hide).
		setRenderMode: ( mode: number, enabled: boolean ) => renderer.setWorldRenderMode( mode, enabled ),
		characterCullCensus: () => renderer.characterStats( true, true ),
		camera: () => input.camera(),
		worldView: () => renderer.worldView(),
		takeNative: () => presentation.takeNative()
	};
}
