import { harbour } from "./harbour";
/*
===========================================================================

runtime.ts - the client runtime: its owners and how they are wired

Creates every runtime owner (assets, platform, simulation host, world,
characters, audio, UI, renderer), wires them through the runtime's own
stages, and starts the frame loop (runtime-frame.ts), which runs them in
a fixed stage order. When the world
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
- runtime-frame.ts, runtime-frame-ports.ts: the frame loop, its stage
  order and its one awaited readback (the sealed frame barrier), and the
  ports it reaches the owners through
- runtime-lifetime.ts: the owners it created, disposed newest first
- runtime-telemetry.ts, runtime-status.ts, runtime-incidents.ts,
  runtime-report-context.ts: measurement, standing errors, incidents and
  bug reports

===========================================================================
*/

import { createTableVoice } from "./platform/table-voice";
import { nearestSeat } from "@/engine/foundation/gameplay/tavern-dining";
import { openDarts } from "./platform/black-gull-darts";
import { createLifetime, disposeAfterFailure, type Lifetime } from "./runtime-lifetime";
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
import { createTelemetry } from "./runtime-telemetry";
import { createReportContext } from "./runtime-report-context";
import { createPresentationRandom } from "./random/random";
import { createNativeCadence } from "@/engine/foundation/rendering/native-cadence";
import { browserDisplayClass, phoneDisplay } from "@/engine/foundation/ui/experimental-display";
import type { UniqueNotifySettings } from "@/engine/foundation/gameplay/unique-status";
import { createNavigationStream } from "./navigation/navigation";
import { createFrontend, type FrontendReadiness } from "./frontend/frontend";
import { createUi } from "./ui/ui";
import { createAudio } from "./audio/audio";
import { createRuntimeFireworks } from "./runtime-fireworks";
import { createCharacterPresentation } from "./characters/characters";
import { creationProtectorFloor } from "@/engine/foundation/ui/character-create";
import { createWorldStream } from "./world/world";
import { createPresentation } from "./presentation/presentation";
import { createAssets } from "./assets/assets";
import { createReleaseWatch, releaseNotice } from "./release/release-watch";
import { createInput } from "./input/input";
import { createPlatform } from "./platform/platform";
import { chatHistoryScope } from "@/engine/foundation/gameplay/chat-history";
import { createBuildInfo } from "./build-info/build-info";
import { createBugReport, diagnosticActors, diagnosticMovers } from "./bug-report/bug-report";
import { UNCAUGHT_ERROR_CODE } from "@/engine/contracts/network";
import { frameProbe } from "./frame-probes";
import { createFrameWork } from "./frame-work";
import { createFramePacing } from "./frame-pacing";
import { createRenderer } from "./renderer/renderer";
import { createSimulationHost } from "./simulation/host";
import { createReplayRecorder } from "./replay/replay";
import { createPresenceReporter } from "./presence/presence";
import {
	createLocalMover,
	moverFrame,
	moverPredicts,
	moverWorldOf,
	predictApproachWalk,
	predictGoalWalk
} from "./movement/local-mover";
import type { Pose } from "@/engine/contracts/gameplay";
import type { RuntimeControl, RuntimeDiagnostics } from "@/engine/contracts/runtime";
import type { UiEvent } from "@/engine/contracts/ui";
import type { SessionCommand } from "@/engine/contracts/session";
import type { WorldClickInput } from "@/engine/contracts/input";
import { startFrameLoop } from "./runtime-frame";
import type { RuntimeState } from "./runtime-frame-ports";

// The build's ordered background install list (buildBackgroundInstallAsset.mjs).
const BACKGROUND_INSTALL_LIST = "/assets/delivery/background-install.json";
// The live page a release check compares against (release-watch.ts).
const RELEASE_PAGE = "/play";
// The resource families behind the loading screen whose standing error is
// also filed as a client incident (#2337).
const INCIDENT_SOURCES: ReadonlySet<string> = new Set( [ "Frontend", "Characters", "Audio", "Interface", "Assets" ] );
// 698962 / 687A88: a CICATStruct whose state word (+0x764) is destroyed
// (bit 1) or opened (bit 2) is no world pick: the click walks instead, and
// the hover clears its hover mark (+0xE8), so its name shows only in range.
const STRUCTURE_CLICK_THROUGH_STATE = 3;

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
composeRuntime
================
*/
function composeRuntime( start: RuntimeStart, lifetime: Lifetime ): RuntimeControl {
	const canvas = start.canvas, diagnostics = start.diagnostics, own = lifetime.own, dispose = lifetime.dispose;
	const origin = new URL( "/", import.meta.url ).href;
	const state: RuntimeState = { session: null };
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
	// The worker port already cloned each entity for us. Presentation
	// is its first reader and can adopt and freeze that copy directly.
	const presentation = own( createPresentation( true, "recent" ) );
	const assets = own( createAssets() );
	const fireworks = createRuntimeFireworks();
	const audio = own( createAudio( assets, origin, random, Math.trunc( performance.now() ) >>> 0 ) );
	const input = createInput( event => keys.input( event ) );
	const frameWork = createFrameWork();
	const framePacing = createFramePacing();
	// Port-only, custom (#6049): the developer replay recorder, inert until
	// its Experimental row is on; the host hands it the worker's events.
	const replay = own( createReplayRecorder( {
		session: command => simulation.session( command ),
		camera: { read: () => input.camera(), observe: observer => input.observeCamera( observer ) },
		entities: () => presentation.entities()
	} ) );
	const simulation = own( createSimulationHost( event => replay.receive( event ), audio => voice.receive( audio ) ) );
	const voice = own( createTableVoice(
		() => {
			const game = presentation.gameplay();
			if (
				game?.boat !== 1 || !game.pose || state.session?.phase !== "world" ||
				presentation.read( game.localGid )?.movementMode !== 4
			) return -1;
			return nearestSeat( game.pose );
		},
		() => ui.editingText(),
		gid => presentation.read( gid )?.name,
		( seat, audio ): void => {
			simulation.session( { kind: "gameplay", command: { kind: "table-voice", seat, audio } } );
		}
	) );
	// Port-only, custom (owner 2026-12-11): the minute presence report the
	// server's beta silk rule reads (SRO_BETA_SILK_PRESENCE); only counts.
	own( createPresenceReporter( { session: command => simulation.session( command ) } ) );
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
	const renderer = own( createRenderer( canvas, random, audio.enqueue, diagnostics, harbour ) );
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
		creationProgress: () => characters.previewProgress(),
		art: ( phase, generation ) => ui.frontendArtReady( phase, generation )
	};
	const sessions = createSessionCommands( {
		session: command => simulation.session( command ),
		startEntry: () => frontend.start(),
		chatHistory: character =>
			platform.chatHistory( chatHistoryScope( state.session?.divisionId ?? "", character ) ),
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
		wholeGameInstall: enabled => assets.wholeGameInstall( enabled ),
		replayRecorder: enabled => replay.enable( enabled ),
		otherPlayerEffects: value => characters.otherPlayerEffects( value ),
		enragedAura: enabled => characters.enragedAura( enabled ),
		fireworkShows: enabled => fireworks.enable( enabled ),
		audioOptions: value => audio.options( value ),
		gameOptions: value => characters.options( value ),
		session: command => simulation.session( command ),
		retryWorld: () => retryWorld(),
		flowerArmed: () => placementArmed(),
		spectatorFlies: code => keys.spectatorFlies( code ),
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
			// Deliver every delta. Repaint continuous drags on the UI clock,
			// keeping presses, releases and cancellation immediate.
			if ( event.kind !== "drag" ) uiCadence.reset();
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
		session: () => state.session,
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
			visualActors: () => renderer.characterActors(),
			gpuAllocations: () => renderer.gpuAllocations(),
			nativeHistory: () => presentation.nativeHistory(),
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
					session: state.session,
					gameplay,
					target: gameplay?.target ? presentation.read( gameplay.target ) : undefined,
					entities: presentation.entities().length,
					actors: () => diagnosticActors( presentation.entities(), gameplay?.pose ),
					movers: () => diagnosticMovers( presentation.entities(), gameplay?.pose )
				};
			}
		} )
	);
	const ui = own(
		createUi( {
			harbour,
			assets,
			commands: sessionCommand,
			publish: renderer.setUi,
			texture: renderer.setUiTexture,
			base: origin,
			apiBase,
			darts: openDarts,
			innView: () => renderer.worldView(),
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
					chatHistoryScope( state.session?.divisionId ?? "", state.session?.character ?? "" )
				),
			saveV1696Quickslots: value =>
				platform.saveV1696Quickslots(
					chatHistoryScope( state.session?.divisionId ?? "", state.session?.character ?? "" ),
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
				quickbar: {
					loadClickBar: (): unknown => platform.quickbar.loadClickBar(),
					saveClickBar: ( options, scope, rows ) => platform.quickbar.saveClickBar( options, scope, rows ),
					loadQuickbarKeys: (): unknown => platform.quickbar.loadQuickbarKeys(),
					saveQuickbarKeys: record => platform.quickbar.saveQuickbarKeys( record ),
					claimQuickbarKeys: ( keys, capture ) => platform.quickbar.claimQuickbarKeys( keys, capture )
				},
				saveWindowPositions: value => platform.saveWindowPositions( value ),
				uniqueNotifyBook: (): Readonly<Record<string, UniqueNotifySettings>> => platform.uniqueNotifyBook(),
				saveUniqueNotify: ( character: string, value: UniqueNotifySettings ): void =>
					platform.saveUniqueNotify( character, value ),
				serverMissionGaugeBook: (): Readonly<Record<string, true>> => platform.serverMissionGaugeBook(),
				saveServerMissionGauge: ( character: string, hidden: boolean ): void =>
					platform.saveServerMissionGauge( character, hidden )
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
		sessionPhase: () => state.session?.phase,
		isRace: () => frontend.isRace(),
		isDock: () => frontend.isDock(),
		pickRace: ( x, y ) => renderer.pickFrontendRace( x, y ),
		chooseRace: race => chooseRace( race ),
		dockCharacters: () => state.session?.characters ?? [],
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
	const world = own( createWorldStream( assets, renderer, origin, random, harbour ) );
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
			harbour,
			assets,
			renderer,
			origin,
			play: audio.enqueue,
			random,
			soundSurface: world.soundSurface,
			health: presentation,
			soundEnabled: audio.effectsEnabled,
			motion: reports => simulation.session( { kind: "cast-motion", reports } )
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
			worldPlayerMenu,
			assets.setPageHidden,
			frontend.skipIntro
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
			state.session?.phase === "world" && state.session.character ?
				chatHistoryScope( state.session.divisionId ?? "", state.session.character ) :
				null,
		saveChat: ( scope, lines ) => platform.saveChatHistory( scope, lines )
	} );
	const selection = createSelection( {
		displayed: gid => characters.displayedPose( gid ),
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
		inWorld: () => state.session?.phase === "world" && !!presentation.gameplay()?.localGid,
		progress: () => world.progress(),
		frontendReady: () => frontend.worldReady(),
		gameReady: () =>
			simulation.session( { kind: "world-ready", travelRevision: presentation.travel()?.revision ?? 0 } ),
		install: () =>
			assets.install(
				new URL( BACKGROUND_INSTALL_LIST, location.origin ).href,
				phoneDisplay( browserDisplayClass() )
			)
	} );
	const telemetry = createTelemetry( {
		overload: () => frameWork.stats(),
		gpuTiming: () => renderer.gpuTiming(),
		gpuWork: () => renderer.gpuWork(),
		characters: () => renderer.characterStats(),
		visibleGroups: () => renderer.worldStats().visibleGroups,
		pingMs: () => state.session?.phase === "world" ? state.session.pingMs : null,
		build: now => buildInfo.readout( now, platform.diagnosticsActive(), state.session?.phase ),
		present: sample => platform.presentTelemetry( sample )
	}, diagnostics.stages === true );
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

	A ranked duel's spectator (runtime-keys.ts spectating) stands hidden at
	the fight: a press inspects a fighter without walking or attacking.
	================
	*/
	function worldClick( x: number, y: number, click?: WorldClickInput ) {
		if ( keys.spectating() ) return worldInput.inspectFighter( x, y );
		worldInput.click( x, y, click );
	}

	/*
	================
	worldPlayerMenu
	================
	*/
	function worldPlayerMenu( x: number, y: number, uiX: number, uiY: number ) {
		if ( !keys.spectating() ) worldInput.playerMenu( x, y, uiX, uiY );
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
		return frontend.snapshot().phase === "world" && state.session?.phase === "world";
	}

	/*
	================
	chooseRace

	Opens creation for a race with the login shard's protector floor
	(GameConfig +0x129, 72C780/7302B0).
	================
	*/
	function chooseRace( race: 0 | 1 ) {
		frontend.race( race, creationProtectorFloor( characters.uncensored( state.session?.nativeServerName ) ) );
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

	const frameLoop = startFrameLoop( {
		restart: bugReport.restart,
		lifetime,
		dispose,
		state,
		input,
		simulation,
		frameWork,
		framePacing,
		renderer,
		characters,
		telemetry,
		assets,
		platform,
		publication,
		clock,
		sounds,
		presentation,
		frontend,
		frontendReadiness,
		selection,
		ui,
		audio,
		world,
		keys,
		trace,
		navigation,
		entry,
		hover,
		sessions,
		worldInput,
		uiCadence,
		runtimeErrors,
		releaseWatch: {
			step: ( now, triggered, outdated ) => releaseWatch.step( now, triggered, outdated ),
			notice: refused => releaseNotice( releaseWatch.newerAvailable(), refused )
		},
		incidents,
		uiEvents,
		prepareCharacters,
		fireworks
	} );
	return {
		dispose,
		audioSnapshot: () => audio.snapshot(),
		gpuTiming: () => renderer.gpuTiming(),
		gpuWork: () => renderer.gpuWork(),
		retryWorld,
		session: command => sessions.send( command ),
		sessionState: () => state.session,
		entity: gid => presentation.read( gid ),
		gameplay: () => presentation.gameplay(),
		entities: () => presentation.entities(),
		berserkGauge: () => characters.orbGauge(),
		characterActors: () => renderer.characterActors(),
		characterStats: () => renderer.characterStats( true ),
		worldStats: () => renderer.worldStats(),
		worldEntered: () => entry.sent() || entry.ready(),
		worldShown: () => entry.sent() && !frameLoop.loadingVisible(),
		// The native graphic options' draw switches (graphic-options.ts), for
		// a bench that weighs what each category costs the GPU (--hide).
		setRenderMode: ( mode: number, enabled: boolean ) => renderer.setWorldRenderMode( mode, enabled ),
		characterCullCensus: () => renderer.characterStats( true, true ),
		camera: () => input.camera(),
		placeCamera: view => input.placeCamera( view ),
		worldView: () => renderer.worldView(),
		takeNative: () => presentation.takeNative()
	};
}
