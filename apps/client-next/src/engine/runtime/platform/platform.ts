/*
===========================================================================

platform.ts - the browser page the runtime runs in

Owns everything the runtime touches outside the canvas pixels: raw pointer
and keyboard input, stored player preferences, the DOM mirror of the GPU
interface, the cursor, and the boot loading overlay with its one-line
account of what is loading and how fast.

===========================================================================
*/

import {
	defaultExtendedQuickslot,
	extendedQuickslotOptions,
	type ExtendedQuickslotOptions
} from "@/engine/foundation/ui/extended-quickslot";
import { chatBlocks } from "@/engine/foundation/gameplay/chat-blocks";
import { createQuickbarPlatform } from "./quickbar-platform";
import { v1696QuickslotBook, v1696QuickslotRecord } from "@/engine/foundation/ui/v1696-quickslots";
import {
	chatHistoryBook,
	chatHistorySavedBook,
	storedChatLines,
	type StoredChatLine
} from "@/engine/foundation/gameplay/chat-history";
import {
	defaultVideoOptions,
	fitCanvasViewport,
	surfaceSize,
	uiPixelScaleFor,
	videoOptions,
	type VideoOptions
} from "@/engine/foundation/rendering/video-options";
import { defaultInputOptions, inputOptions, virtualKey, type InputOptions } from "@/engine/foundation/ui/input-options";
import { createLayoutKeys } from "@/engine/foundation/ui/layout-keys";
import { cameraDragButtons, worldMousedownActions } from "@/engine/foundation/ui/mouse-modes";
import { createPlayerActionPress } from "@/engine/foundation/ui/player-action-menu";
import { sightMode, type SightMode } from "@/engine/foundation/rendering/camera-options";
import { initialAudioOptions, audioOptions, type AudioOptions } from "@/engine/foundation/audio/options";
import { cameraWheelDelta } from "@/engine/foundation/rendering/camera-wheel";
import { createTouchCamera, type TouchCameraOutput } from "@/engine/foundation/rendering/touch-camera";
import {
	EXPERIMENTAL_STORAGE_KEY,
	FIRST_EXPERIMENTAL_STORAGE_KEY,
	FOURTH_EXPERIMENTAL_STORAGE_KEY,
	PREVIOUS_EXPERIMENTAL_STORAGE_KEY,
	SECOND_EXPERIMENTAL_STORAGE_KEY,
	browserDisplayClass,
	experimentalOptions,
	phoneDisplay,
	previewInterfaceOption,
	storedExperimentalOptions,
	uiScaleFactor,
	type ExperimentalOptions
} from "@/engine/foundation/ui/experimental-options";
import { gameOptions, initialGameOptions, type GameOptions } from "@/engine/foundation/gameplay/game-options";
import {
	uniqueNotifyBook,
	uniqueNotifySavedBook,
	type UniqueNotifySettings
} from "@/engine/foundation/gameplay/unique-status";
import { serverMissionGaugeBook, serverMissionGaugeSavedBook } from "@/engine/foundation/ui/server-mission";
import { windowPositions, type WindowPositions } from "@/engine/foundation/ui/window-positions";
import { createUiBridge } from "./ui/ui";
import { createTelemetry } from "./telemetry";
import { createFeaturesMenu } from "./features-menu";
import { createAttendanceNotice } from "./attendance-notice";
import { createKeepAwake } from "./keep-awake";
import { createCursor } from "./ui/cursor";
import type { UiEvent, UiSemantics } from "@/engine/contracts/ui";
import type { RawInput, WorldClickInput } from "@/engine/contracts/input";
import type { Platform, ReleaseNotice } from "@/engine/contracts/runtime";
import type { AssetProgress } from "@/engine/contracts/assets";
import { loadingDetailText } from "@/engine/foundation/ui/loading-detail";

// How often the loading detail line may change while only its rate moves.
const LOADING_DETAIL_REFRESH_MS = 250;

// The update prompt's line for each shown notice (presentUpdate). "updating"
// names no click: a reload before the page moves would be refused again.
const UPDATE_NOTICE_TEXT = {
	updating: "Silkroad Online is being updated. The game continues on its own in a moment.",
	newer: "Silkroad Online has been updated. Refresh to continue playing."
} as const;

// The tab's last automatic reload (sessionStorage), and the gap within which a
// second one is refused: a page that reloads and is still served the old
// release must not loop.
const RELEASE_RELOAD_KEY = "sro-release-reload-ms";
const RELEASE_RELOAD_GAP_MS = 60 * 1000;
// The character this tab last entered (sessionStorage): a session
// restore resumes it, and only it, so a second tab of one browser is
// offered character select instead of the first tab's character (#5496).
const TAB_CHARACTER_KEY = "sro-tab-character";
const V1696_QUICKSLOT_KEY = "sro:v1696:quickslots:1"; // Port-only, not native (v1.696 interface, #5118): scoped bindings.
// Maximum right-click travel in CSS pixels before it is a camera drag.
const PLAYER_MENU_CLICK_SLOP = 4;
const SECONDARY_MOUSE_BUTTON = 2;

/*
================
takeReleaseReload

True, and stamps the tab, when no automatic reload ran in the last
RELEASE_RELOAD_GAP_MS. Storage can throw (a private window, blocked site
data); then the reload is refused and the player gets the Refresh button,
the safe side of a loop.
================
*/
function takeReleaseReload( nowMs: number ): boolean {
	try {
		const last = Number( sessionStorage.getItem( RELEASE_RELOAD_KEY ) );
		if ( Number.isFinite( last ) && last > 0 && nowMs - last < RELEASE_RELOAD_GAP_MS ) return false;
		sessionStorage.setItem( RELEASE_RELOAD_KEY, String( nowMs ) );
		return true;
	} catch {
		return false;
	}
}

/*
================
createPlatform

Owns the page: the canvas, raw input, stored preferences, the DOM UI bridge,
the cursor, the boot loading overlay and the diagnostics chips.
================
*/
export function createPlatform(
	canvas: HTMLCanvasElement,
	status: HTMLOutputElement,
	onClose: () => void,
	onInput: ( event: RawInput ) => void,
	onGesture: () => void = () => {},
	onUi: ( event: UiEvent ) => void = () => {},
	blocksUi: ( x: number, y: number ) => boolean = () => false,
	onWorldClick: ( x: number, y: number, click?: WorldClickInput ) => void = () => {},
	onWorldHover: ( point: readonly [number, number] | null ) => void = () => {},
	placementArmed: () => boolean = () => false,
	onWorldPlayerMenu: ( x: number, y: number, uiX: number, uiY: number ) => void = () => {},
	onPageHidden: ( hidden: boolean ) => void = () => {},
	onSkipIntro: () => void = () => {}
): Platform {
	const lifetime = new AbortController();
	let lastUi: UiSemantics | null = null;
	// The canvas CSS box, kept current by a ResizeObserver. Reading
	// clientWidth every frame forces a synchronous layout whenever the UI
	// touched the DOM that frame (a trace showed it among the top costs).
	const canvasBox = { width: canvas.clientWidth, height: canvas.clientHeight };
	// Backing pixels per CSS pixel: devicePixelRatio unless surfaceSize
	// clamped the store (#4028); pointer mapping and the UI scale use it so a
	// click lands on what the clamped frame drew there.
	let surfacePixelRatio = devicePixelRatio;
	const canvasObserver = typeof ResizeObserver === "undefined" ?
		null :
		new ResizeObserver( refreshCanvasBox );
	canvasObserver?.observe( canvas );
	/*
	================
	refreshCanvasBox
	================
	*/
	function refreshCanvasBox(): void {
		const box = canvas.getBoundingClientRect();
		canvasBox.width = box.width;
		canvasBox.height = box.height;
	}
	/*
	================
	canvasSize

	The canvas CSS size; read live only where no ResizeObserver exists.
	================
	*/
	function canvasSize(): { readonly width: number; readonly height: number; } {
		if ( !canvasObserver ) refreshCanvasBox();
		return canvasBox;
	}
	const blockKey = "sro:v1150:chatting-blocks:1";
	let localBlocks: readonly string[] = [];
	try {
		const stored = localStorage.getItem( blockKey );
		if ( stored !== null ) localBlocks = chatBlocks( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Chatting blocks could not be restored: " + String( error );
	}
	onUi( { kind: "chat-blocks", value: localBlocks } );
	const experimentalKey = EXPERIMENTAL_STORAGE_KEY;
	// Local snapshot-enabled launchers expose Record on first visit. A
	// pre-existing default false is not an explicit local opt-out.
	const localReplay = import.meta.env.DEV && import.meta.env.VITE_LOCAL_REPLAY === "on";
	const localRecorderKey = experimentalKey + ":local-recorder";
	let experimental = experimentalOptions();
	try {
		const { options, raw: value } = storedExperimentalOptions( localStorage );
		experimental = options;
		if ( localReplay && localStorage.getItem( localRecorderKey ) !== "off" ) {
			experimental = { ...experimental, replayRecorder: true };
		}
		// Preserve a prior explicit console opt-in until the unified preference is saved.
		if (
			(value === null ||
				(typeof value === "object" && !Array.isArray( value ) && !("developerDiagnostics" in value))) &&
			localStorage.getItem( "sro.developerDiagnostics" ) === "true"
		) {
			experimental = { ...experimental, developerDiagnostics: true };
		}
	} catch ( error ) {
		status.value = "Experimental options could not be restored: " + String( error );
	}
	onUi( { kind: "experimental-preferences", value: experimental } );
	// Port-only (#3531): the Unique Status window's notify book,
	// character name to its list. A corrupt record restores as empty.
	const uniqueNotifyKey = "sro:v1150:unique-notify:1";
	let uniqueNotify: Readonly<Record<string, UniqueNotifySettings>> = {};
	try {
		const stored = localStorage.getItem( uniqueNotifyKey );
		if ( stored !== null ) uniqueNotify = uniqueNotifyBook( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Unique notify list could not be restored: " + String( error );
	}
	/*
	================
	storedUniqueNotifyBook

	The book the store holds now (#4433): another tab (the website's
	/uniques page writes the same record) may have saved since this
	tab loaded, so saves and cross-tab edits re-read instead of
	trusting the copy above. A corrupt record reads as the book we
	already hold, so a bad write never shrinks it here.
	================
	*/
	function storedUniqueNotifyBook(): Readonly<Record<string, UniqueNotifySettings>> {
		try {
			const stored = localStorage.getItem( uniqueNotifyKey );
			return stored === null ? {} : uniqueNotifyBook( JSON.parse( stored ) );
		} catch {
			return uniqueNotify;
		}
	}
	// A save in another tab reaches this one without a reload (#4433);
	// our own writes never fire this event in the tab that made them.
	addEventListener( "storage", ( event: StorageEvent ) => {
		if ( event.key !== null && event.key !== uniqueNotifyKey ) return;
		uniqueNotify = storedUniqueNotifyBook();
	}, { signal: lifetime.signal } );
	// Port-only, custom (SRO_SERVER_MISSIONS, owner F49): the characters
	// that hid the Server Mission gauge, kept as the notify book is (one
	// record per site, so per shard; a save re-reads before it writes).
	const serverMissionGaugeKey = "sro:v1150:server-mission-gauge:1";
	let serverMissionGauge: Readonly<Record<string, true>> = {};
	/*
	================
	storedServerMissionGaugeBook

	The book the store holds now; a corrupt record reads as the book we
	already hold, so a bad write never shrinks it here.
	================
	*/
	function storedServerMissionGaugeBook(): Readonly<Record<string, true>> {
		try {
			const stored = localStorage.getItem( serverMissionGaugeKey );
			return stored === null ? {} : serverMissionGaugeBook( JSON.parse( stored ) );
		} catch {
			return serverMissionGauge;
		}
	}
	serverMissionGauge = storedServerMissionGaugeBook();
	addEventListener( "storage", ( event: StorageEvent ) => {
		if ( event.key !== null && event.key !== serverMissionGaugeKey ) return;
		serverMissionGauge = storedServerMissionGaugeBook();
	}, { signal: lifetime.signal } );
	// Port-only (chat-history.ts; default by owner decision 2026-11-26):
	// the chat lines the browser keeps per character across a reload,
	// scope to lines. The worker never touches storage: the runtime
	// saves the presented log here and offers a character's record back
	// ahead of its entry. A corrupt record restores as empty.
	const chatHistoryKey = "sro:v1150:chat-history:1";
	let chatHistory: Readonly<Record<string, readonly StoredChatLine[]>> = {};
	try {
		const stored = localStorage.getItem( chatHistoryKey );
		if ( stored !== null ) chatHistory = chatHistoryBook( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Chat history could not be restored: " + String( error );
	}
	/*
	================
	storedChatHistoryBook

	The book the store holds now (#4433's rule, as the notify book):
	saves re-read instead of trusting the copy above, so a record
	another tab wrote since this tab loaded survives; a corrupt record
	reads as the book we already hold.
	================
	*/
	function storedChatHistoryBook(): Readonly<Record<string, readonly StoredChatLine[]>> {
		try {
			const stored = localStorage.getItem( chatHistoryKey );
			return stored === null ? {} : chatHistoryBook( JSON.parse( stored ) );
		} catch {
			return chatHistory;
		}
	}
	/*
	================
	storedV1696QuickslotBook
	================
	*/
	function storedV1696QuickslotBook(): ReturnType<typeof v1696QuickslotBook> {
		// Port-only, not native (v1.696 interface, #5118): corrupt storage restores an empty book.
		try {
			const stored = localStorage.getItem( V1696_QUICKSLOT_KEY );
			return stored === null ? Object.create( null ) : v1696QuickslotBook( JSON.parse( stored ) );
		} catch {
			return Object.create( null );
		}
	}
	const preferenceKey = "sro:v1150:game-options:1";
	let preferences = initialGameOptions();
	try {
		const stored = localStorage.getItem( preferenceKey );
		if ( stored !== null ) preferences = gameOptions( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Game options could not be restored: " + String( error );
	}
	onUi( { kind: "preferences", value: preferences } );
	const audioKey = "sro:v1150:audio-options:1";
	let audio = initialAudioOptions();
	try {
		const stored = localStorage.getItem( audioKey );
		if ( stored !== null ) audio = audioOptions( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Audio options could not be restored: " + String( error );
	}
	onUi( { kind: "audio-preferences", value: audio } );
	const cameraKey = "sro:v1150:sight-mode:1";
	let camera: SightMode = 0;
	try {
		const stored = localStorage.getItem( cameraKey );
		if ( stored !== null ) camera = sightMode( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Camera option could not be restored: " + String( error );
	}
	onUi( { kind: "camera-preferences", value: camera } );
	const quickslotKey = "sro:v1150:extended-quickslot:1";
	let quickslots = defaultExtendedQuickslot();
	try {
		const stored = localStorage.getItem( quickslotKey );
		if ( stored !== null ) quickslots = extendedQuickslotOptions( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Quickslot options could not be restored: " + String( error );
	}
	onUi( { kind: "quickslot-preferences", value: quickslots } );
	// 6A06B0 reads Settingwndpos.dat when the interface is created.
	const windowPositionsKey = "sro:v1150:window-positions:1";
	try {
		const stored = localStorage.getItem( windowPositionsKey );
		if ( stored !== null ) {
			let value: WindowPositions | null;
			try {
				value = windowPositions( JSON.parse( stored ) );
			} catch ( error ) {
				status.value = "Window positions could not be restored: " + String( error );
				value = null;
			}
			onUi( { kind: "window-positions", value } );
		}
	} catch ( error ) {
		status.value = "Window positions could not be restored: " + String( error );
	}
	const inputKey = "sro:v1150:input-options:1";
	let bindings = defaultInputOptions();
	try {
		const stored = localStorage.getItem( inputKey );
		if ( stored !== null ) bindings = inputOptions( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Input options could not be restored: " + String( error );
	}
	onUi( { kind: "input-preferences", value: bindings } );
	const videoKey = "sro:v1150:video-options:1";
	let video = defaultVideoOptions();
	try {
		const stored = localStorage.getItem( videoKey );
		if ( stored !== null ) video = videoOptions( JSON.parse( stored ) );
	} catch ( error ) {
		status.value = "Video options could not be restored: " + String( error );
	}
	onUi( { kind: "video-preferences", value: video } );
	/*
	================
	displayScale

	CSS pixels per native UI pixel. Full-window UI follows display density,
	with whole physical pixels per bitmap texel to keep retail text sharp.
	Explicit screen sizes retain their selected physical-pixel dimensions.
	================
	*/
	function displayScale(): number {
		// uiPixelScale reads the viewport first, so the ratio is this frame's.
		return uiPixelScale() / surfacePixelRatio * uiScaleFactor( experimental ); // UI size: 1 at native 100
	}
	/*
	================
	uiPixelScale

	Nearest integer enlargement restores logical UI size on Retina displays
	without interpolating bitmap text at fractional browser/OS scales. A
	window smaller than the native minimum gets the compact layout at that
	enlargement; a larger one steps down to keep the desktop HUD
	(uiPixelScaleFor). This also covers a docked browser inspector.
	================
	*/
	function uiPixelScale(): number {
		const physical = readViewport();
		if ( video.displaySize ) return 1;
		return uiPixelScaleFor( physical.width, physical.height, surfacePixelRatio );
	}
	/*
	================
	layoutCanvas

	A chosen screen size is the game area itself, centred on the full-screen
	page with black around it, not a stretched low-resolution image: the
	interface keeps its native pixel size and stays sharp. Without one the
	canvas fills the page, except while pinVisualViewport is armed for a
	rotation settle, when it pins to the settled visualViewport box.
	================
	*/
	let pinVisualViewport = false;
	function layoutCanvas() {
		if ( typeof window.scrollTo === "function" ) window.scrollTo( 0, 0 );
		const fit = fitCanvasViewport( window, video.displaySize, pinVisualViewport ), style = canvas.style;
		if ( !fit.pinned ) {
			style.position =
				style.left =
				style.top =
				style.width =
				style.height =
					"";
			document.body.style.background = "";
		} else {
			style.position = fit.letterboxed ? "absolute" : "fixed";
			style.left = fit.left + "px";
			style.top = fit.top + "px";
			style.width = fit.width + "px";
			style.height = fit.height + "px";
			document.body.style.background = fit.letterboxed ? "#000" : "";
		}
		// A chosen size or visualViewport pin takes effect this frame, not after the observer reports.
		refreshCanvasBox();
	}
	layoutCanvas();
	let pendingRefitFrames = 0, lastRefitAt = -Infinity, refitFrameStepped = false;
	/*
	================
	resizeCanvas

	Browser zoom can leave the physical UI size unchanged. Reposition its DOM
	controls even when the retained UI therefore has no new publication.
	Rotation refits also step across the next two frames (readViewport):
	iOS standalone fires resize before innerHeight and safe areas settle.
	================
	*/
	function resizeCanvas( settle?: boolean | Event ) {
		if ( settle !== false ) {
			pendingRefitFrames = 2;
			lastRefitAt = performance.now();
			refitFrameStepped = true;
			// Only rotation arms the pin (orientationchange, or screen.orientation
			// "change"); keyboard/pinch resizes use the layout viewport only.
			const eventType = typeof settle === "object" ? settle.type : "";
			if ( eventType === "orientationchange" || eventType === "change" ) pinVisualViewport = true;
		}
		layoutCanvas();
		if ( lastUi ) bridge.present( lastUi );
	}
	addEventListener( "resize", resizeCanvas, { signal: lifetime.signal } );
	addEventListener( "orientationchange", resizeCanvas, { signal: lifetime.signal } );
	if ( typeof screen !== "undefined" && typeof screen.orientation?.addEventListener === "function" ) {
		screen.orientation.addEventListener( "change", resizeCanvas, { signal: lifetime.signal } );
	}
	if ( typeof visualViewport !== "undefined" && visualViewport ) {
		visualViewport.addEventListener( "resize", resizeCanvas, { signal: lifetime.signal } );
		visualViewport.addEventListener( "scroll", resizeCanvas, { signal: lifetime.signal } );
	}
	let densityQuery = matchMedia( `(resolution: ${devicePixelRatio}dppx)` );
	/*
	================
	densityChanged

	Moving between displays can change density without a CSS resize. Rearm
	the exact-density query and reposition retained controls in that case too.
	================
	*/
	function densityChanged() {
		densityQuery.removeEventListener( "change", densityChanged );
		densityQuery = matchMedia( `(resolution: ${devicePixelRatio}dppx)` );
		densityQuery.addEventListener( "change", densityChanged );
		resizeCanvas();
	}
	densityQuery.addEventListener( "change", densityChanged );
	/*
	================
	uiPoint

	A pointer position in UI pixels.
	================
	*/
	function uiPoint( event: { clientX: number; clientY: number; } ): [number, number] {
		const r = canvas.getBoundingClientRect(), scale = displayScale();
		return [ (event.clientX - r.left) / scale, (event.clientY - r.top) / scale ];
	}
	/*
	================
	publishPreferences
	================
	*/
	function publishPreferences( next: GameOptions ) {
		localStorage.setItem( preferenceKey, JSON.stringify( next ) );
		preferences = next;
		onUi( { kind: "preferences", value: next } );
	}
	// A browser can change display mode only during a user gesture. Apply is
	// that gesture; restoring preferences at startup must not request fullscreen.
	let displayRequest = false;
	const syncDisplay = () => {
		if ( lifetime.signal.aborted ) return;
		try {
			publishPreferences( { ...preferences, windowMode: document.fullscreenElement === null } );
		} catch ( error ) {
			status.value = "Display preference could not be saved: " + String( error );
		}
	};
	document.addEventListener( "fullscreenchange", syncDisplay, { signal: lifetime.signal } );
	window.addEventListener( "wheel", event => {
		const [x, y] = uiPoint( event );
		if ( blocksUi( x, y ) ) {
			event.preventDefault();
			onUi( { kind: "scroll", x, y, delta: event.deltaY } );
		}
	}, { signal: lifetime.signal, passive: false } );
	const cursor = createCursor();
	// Release skew: a one-shot "visible again" trigger, and the refresh offer
	// the page shell carries hidden (index.html #update-notice).
	let visibleAgain = false;
	let onlineAgain = false;
	// A newer release is live: like a native client the gateway sends to the
	// patcher, the outdated page stops playing until it reloads.
	let updateNoticeShown: ReleaseNotice = "none";
	window.addEventListener( "online", () => {
		onlineAgain = true;
	}, { signal: lifetime.signal } );
	const updateNotice = document.getElementById( "update-notice" );
	const updateText = updateNotice?.querySelector( "span" );
	const updateButton = updateNotice?.querySelector( "button" );
	updateButton?.addEventListener( "click", () => location.reload(), {
		signal: lifetime.signal
	} );
	onPageHidden( document.hidden );
	document.addEventListener( "visibilitychange", () => {
		onPageHidden( document.hidden );
		if ( document.visibilityState === "visible" ) visibleAgain = true;
	}, { signal: lifetime.signal } );
	const loading = document.getElementById( "startup-loading" );
	// A tap can precede the application bundle. The HTML control remembers
	// that choice until the frontend owns its first frame.
	const skip = loading?.querySelector<HTMLInputElement>( "#skip-intro" );
	/*
	================
	skipIntro
	================
	*/
	function skipIntro() {
		if ( !skip?.checked ) return;
		skip.disabled = true;
		onSkipIntro();
	}
	// A phone has no memory to spare for the intro's city (#4545).
	if ( skip && (experimental.skipTitleScene || phoneDisplay( browserDisplayClass() )) ) skip.checked = true;
	skip?.addEventListener( "change", skipIntro, { signal: lifetime.signal } );
	skipIntro();
	const loadingLabel = loading?.querySelector( ".sro-boot-loading__label" );
	const loadingDetail = loading?.querySelector( ".sro-boot-loading__detail" );
	// The detail line's view of the downloads: the latest progress and when the
	// byte count last grew, so a stalled transfer reads as waiting, not hung.
	let assetProgress: AssetProgress | null = null, bytesSeen = -1, bytesGrewAt = 0, detailAt = 0;
	let loadingState = { active: false, error: null as string | null, step: "Starting Silkroad Online" };
	/*
	================
	refreshLoadingDetail

	Asset work advances independently of retained UI snapshots. Refresh the
	visible status from both owners so an unchanged screen cannot freeze it.
	================
	*/
	function refreshLoadingDetail( now: number, force = false ) {
		if ( !loadingDetail || (!loadingState.active && !loadingState.error) ) return;
		if ( !force && now - detailAt < LOADING_DETAIL_REFRESH_MS ) return;
		const detail = loadingState.error ?? loadingDetailText( loadingState.step, assetProgress, now - bytesGrewAt );
		if ( loadingDetail.textContent !== detail ) loadingDetail.textContent = detail;
		detailAt = now;
	}
	// Transfer accounting is developer information, not part of native loading art.
	const transfer = import.meta.env.MODE !== "beta" && new URLSearchParams( location.search ).has( "diagnostics" ) ?
		document.getElementById( "loading-transfer" ) :
		null;
	let transferAt = 0;
	const transferFields = new Map(
		[ "title", "file", "bytes", "speed", "files", "cache", "queue" ].map(
			key => [ key, transfer?.querySelector( `[data-transfer="${key}"]` ) ]
		)
	);
	/*
	================
	transferText
	================
	*/
	function transferText( key: string, text: string ) {
		const node = transferFields.get( key );
		if ( node && node.textContent !== text ) node.textContent = text;
	}
	status.hidden = import.meta.env.MODE === "beta" || !new URLSearchParams( location.search ).has( "diagnostics" );
	const fpsChip = document.getElementById( "fps-chip" );
	// The login screen's project credit (index.html #title-credit), hidden
	// everywhere else.
	const titleCredit = document.getElementById( "title-credit" );
	// The Features button beside the minimap (features-menu.ts): a chosen
	// entry goes to ui.ts as an ordinary activate.
	const featuresMenu = createFeaturesMenu( fpsChip, id => onUi( { kind: "activate", id } ), lifetime.signal );
	// The attendance reward notice under it (wave 1 slice 9): Receive is
	// an ordinary activate too.
	const attendanceNoticeBox = createAttendanceNotice(
		fpsChip,
		id => onUi( { kind: "activate", id } ),
		lifetime.signal
	);
	const keepAwake = createKeepAwake();
	const telemetry = createTelemetry( {
		enabled: experimental.developerDiagnostics,
		onChange: enabled => saveExperimentalOptions( { ...experimental, developerDiagnostics: enabled } )
	} );
	/*
	================
	saveExperimentalOptions

	One owner for settings and console changes. Storage denial must not leave
	the current tab's saved preference and diagnostics icon disagreeing.
	================
	*/
	function saveExperimentalOptions( value: ExperimentalOptions ) {
		experimental = experimentalOptions( value );
		try {
			localStorage.setItem( experimentalKey, JSON.stringify( experimental ) );
			if ( localReplay ) localStorage.setItem( localRecorderKey, experimental.replayRecorder ? "on" : "off" );
			localStorage.removeItem( FOURTH_EXPERIMENTAL_STORAGE_KEY );
			localStorage.removeItem( PREVIOUS_EXPERIMENTAL_STORAGE_KEY );
			localStorage.removeItem( SECOND_EXPERIMENTAL_STORAGE_KEY );
			localStorage.removeItem( FIRST_EXPERIMENTAL_STORAGE_KEY );
			localStorage.removeItem( "sro.developerDiagnostics" );
		} catch ( error ) {
			status.value = "Experimental options could not be saved: " + String( error );
		}
		telemetry.setDiagnostics( experimental.developerDiagnostics );
		onUi( { kind: "experimental-preferences", value: experimental } );
	}
	// Port-only, not native (v1.696 interface, #5118): the developer preview switch, hidden in beta.
	const interfacePreview = import.meta.env.MODE === "beta" ? null : previewInterfaceOption( location.search );
	if ( interfacePreview !== null && interfacePreview !== experimental.v1696Interface ) {
		saveExperimentalOptions( { ...experimental, v1696Interface: interfacePreview } );
	}
	window.addEventListener( "pointerdown", onGesture, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "pagehide", onClose, { signal: lifetime.signal } );
	const bridge = createUiBridge(
		canvas,
		onUi,
		() => onInput( { kind: "release", timeMs: performance.timeOrigin + performance.now() } ),
		( code, down ) => {
			if (
				virtualKey( code ) === bindings.keys[10] || virtualKey( code ) === bindings.keys[30] ||
				code === "AltLeft" || code === "AltRight"
			) {
				onInput( {
					kind: "key",
					code,
					down,
					timeMs: performance.timeOrigin + performance.now()
				} );
			}
		},
		displayScale
	);
	window.addEventListener( "pointermove", event => {
		if ( event.target !== canvas ) return onWorldHover( null );
		const r = canvas.getBoundingClientRect();
		onWorldHover(
			r.width > 0 && r.height > 0 ?
				[ (event.clientX - r.left) / r.width, (event.clientY - r.top) / r.height ] :
				null
		);
	}, { signal: lifetime.signal } );
	window.addEventListener( "blur", () => onWorldHover( null ), { signal: lifetime.signal } );
	document.documentElement.addEventListener( "pointerleave", () => onWorldHover( null ), {
		signal: lifetime.signal
	} );
	let uiPointer = false;
	let playerMenuPress: { x: number; y: number; moved: boolean; } | null = null;
	// Port-only, not native (#3924): the default interface's left-click
	// player menu press, told from a drag by the foundation's slop.
	const playerActionPress = createPlayerActionPress();
	window.addEventListener( "blur", () => {
		playerMenuPress = null;
		playerActionPress.cancel();
	}, { signal: lifetime.signal } );
	window.addEventListener( "mousemove", event => {
		playerActionPress.move( event.clientX, event.clientY );
		if ( !playerMenuPress ) return;
		if (
			Math.hypot( event.clientX - playerMenuPress.x, event.clientY - playerMenuPress.y ) > PLAYER_MENU_CLICK_SLOP
		) {
			playerMenuPress.moved = true;
		}
	}, { signal: lifetime.signal } );
	// Port-only, not native (v1.696 interface, #5118): release a stationary right-click as a player-menu pick.
	window.addEventListener( "mouseup", event => {
		if ( event.button !== SECONDARY_MOUSE_BUTTON || !playerMenuPress ) return;
		const press = playerMenuPress;
		playerMenuPress = null;
		if ( press.moved || Math.hypot( event.clientX - press.x, event.clientY - press.y ) > PLAYER_MENU_CLICK_SLOP ) {
			return;
		}
		if ( event.target !== canvas || !experimental.v1696Interface || bindings.mouseMode !== 0 || placementArmed() ) {
			return;
		}
		const [uiX, uiY] = uiPoint( event ), box = canvas.getBoundingClientRect();
		if ( blocksUi( uiX, uiY ) || box.width <= 0 || box.height <= 0 ) return;
		if (
			event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top ||
			event.clientY >= box.bottom
		) return;
		onWorldPlayerMenu( (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, uiX, uiY );
	}, { signal: lifetime.signal } );
	// Port-only, not native (#3924): release a stationary left click as a
	// player-menu pick while the Experimental row is on. The press already
	// selected on its way down (67CCA0); only the menu waits for the
	// release, so a drag - of the camera or of anything else - never opens
	// it, and a Shift+click keeps its native whisper.
	window.addEventListener( "mouseup", event => {
		if ( event.button !== 0 ) return;
		if ( event.shiftKey ) {
			playerActionPress.cancel();
			return;
		}
		if ( !playerActionPress.release( event.clientX, event.clientY ) ) return;
		if ( event.target !== canvas || !experimental.playerMenuOnClick || placementArmed() ) return;
		const [uiX, uiY] = uiPoint( event ), box = canvas.getBoundingClientRect();
		if ( blocksUi( uiX, uiY ) || box.width <= 0 || box.height <= 0 ) return;
		if (
			event.clientX < box.left || event.clientX >= box.right || event.clientY < box.top ||
			event.clientY >= box.bottom
		) return;
		onWorldPlayerMenu( (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, uiX, uiY );
	}, { signal: lifetime.signal } );
	const timeMs = () => performance.timeOrigin + performance.now();
	// Owner-authorized port-only mobile gestures. Only the game surface opts
	// out of browser pan/zoom; DOM editors and UI controls keep their own input.
	const previousTouchAction = canvas.style.touchAction;
	canvas.style.touchAction = "none";
	const touchCamera = createTouchCamera();
	const uiTouches = new Set<number>();
	const touchInput = ( outputs: readonly TouchCameraOutput[] ) => {
		for ( const output of outputs ) onInput( { ...output, timeMs: timeMs() } );
	};
	window.addEventListener( "pointerdown", event => {
		if ( event.pointerType !== "touch" ) return;
		if ( event.target !== canvas || blocksUi( ...uiPoint( event ) ) ) {
			uiTouches.add( event.pointerId );
			touchInput( touchCamera.interrupt() );
		}
	}, { capture: true, signal: lifetime.signal } );
	for ( const name of [ "pointerup", "pointercancel" ] as const ) {
		window.addEventListener( name, event => uiTouches.delete( event.pointerId ), {
			capture: true,
			signal: lifetime.signal
		} );
	}
	const pointer = ( event: PointerEvent ) => {
		if ( event.pointerType === "touch" ) {
			if ( !touchCamera.owns( event.pointerId ) ) return;
			const [x, y] = uiPoint( event );
			if ( event.type === "pointerup" ) {
				const tap = touchCamera.tap( event.pointerId, x, y );
				touchInput( touchCamera.up( event.pointerId ) );
				const box = canvas.getBoundingClientRect();
				if ( tap && !blocksUi( x, y ) && box.width > 0 && box.height > 0 ) {
					onWorldClick( (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height, {
						shift: event.shiftKey,
						alt: event.altKey
					} );
				}
			} else touchInput( touchCamera.move( event.pointerId, x, y, cameraDragButtons( bindings.mouseMode ) ) );
			return;
		}
		if ( uiPointer ) {
			if ( event.type === "pointerup" ) uiPointer = false;
			return;
		}
		// Unpressed moves belong to hover. A press establishes the camera's
		// drag origin and an up must still reach it to end the gesture.
		if ( event.type === "pointermove" && !event.buttons ) return;
		const [x, y] = uiPoint( event );
		onInput( {
			kind: "pointer",
			x,
			y,
			buttons: event.buttons,
			timeMs: timeMs()
		} );
	};
	// The game owns pointer gestures on its drawing surface, including RMB
	// camera drag. Browser image menus must not interrupt that gesture.
	canvas.addEventListener( "contextmenu", event => event.preventDefault(), { signal: lifetime.signal } );
	canvas.addEventListener( "dragstart", event => event.preventDefault(), { signal: lifetime.signal } );
	canvas.addEventListener( "pointerdown", event => {
		onGesture();
		if ( event.pointerType === "touch" ) {
			// Suppress compatibility mousedown: only a completed single tap may
			// issue a ground command, never the first finger of a future pinch.
			event.preventDefault();
			const [x, y] = uiPoint( event );
			if ( uiTouches.size || blocksUi( x, y ) ) return;
			if ( document.activeElement instanceof HTMLElement ) document.activeElement.blur();
			canvas.setPointerCapture( event.pointerId );
			touchInput( touchCamera.down( event.pointerId, x, y, cameraDragButtons( bindings.mouseMode ) ) );
			return;
		}
		uiPointer = blocksUi( ...uiPoint( event ) );
		if ( uiPointer ) {
			onInput( { kind: "release", timeMs: timeMs() } );
			return;
		}
		if ( document.activeElement instanceof HTMLElement ) document.activeElement.blur();
		canvas.setPointerCapture( event.pointerId );
		pointer( event );
	}, { signal: lifetime.signal } );
	for ( const name of [ "pointermove", "pointerup" ] as const ) {
		canvas.addEventListener( name, pointer, { signal: lifetime.signal } );
	}
	// Retail 67CCA0 dispatches movement/selection on WM_LBUTTONDOWN and
	// engagement separately on WM_LBUTTONDBLCLK. Pointer drift cannot cancel
	// an already issued command; button-up does not issue another one.
	// Pointer Events emit pointerdown only for the first held mouse button.
	// mousedown also reports LMB pressed during an existing RMB camera drag.
	canvas.addEventListener( "mousedown", event => {
		if (
			(event as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean; }; }).sourceCapabilities
				?.firesTouchEvents
		) return;
		const r = canvas.getBoundingClientRect(), x = event.clientX - r.left, y = event.clientY - r.top;
		const blocked = blocksUi( ...uiPoint( event ) );
		// Port-only, not native: an armed Magic POP summon-flower placement
		// takes the secondary button as its cancel, and the mode's shortcut
		// button (1 in mode 0, 2 in mode 1) must not also fire quickslot 0:
		// a cancel sends nothing.
		const actions = worldMousedownActions( bindings.mouseMode, event.button, blocked, placementArmed() );
		// Port-only, not native (v1.696 interface, #5118): a right click can open a player menu.
		if (
			experimental.v1696Interface && event.button === SECONDARY_MOUSE_BUTTON && !blocked &&
			!actions.cancel && !actions.shortcut && !placementArmed()
		) {
			playerMenuPress = { x: event.clientX, y: event.clientY, moved: false };
		}
		// Port-only, not native (#3924): a left press can open the player
		// menu on its release, while the Experimental row is on.
		if ( experimental.playerMenuOnClick && event.button === 0 && !blocked && !placementArmed() ) {
			playerActionPress.down( event.clientX, event.clientY );
		}
		if ( actions.cancel ) onUi( { kind: "activate", id: "summon-flower-cancel" } );
		// 67CCA0: the mode's shortcut button uses quickslot 0 (CIFUnderBar
		// 0x204 in mode 1, 0x207 in mode 0); the other button orbits.
		if ( actions.shortcut ) onUi( { kind: "activate", id: "hotbar:0" } );
		// A wheel click is a game button: the browser must not start its
		// auto-scroll on the canvas.
		if ( event.button === 1 ) event.preventDefault();
		if ( event.button === 0 && !blocked && r.width > 0 && r.height > 0 ) {
			onWorldClick( x / r.width, y / r.height, {
				shift: event.shiftKey,
				alt: event.altKey,
				ctrl: event.ctrlKey
			} );
		}
	}, { signal: lifetime.signal } );
	canvas.addEventListener( "dblclick", event => {
		if (
			(event as MouseEvent & { sourceCapabilities?: { firesTouchEvents: boolean; }; }).sourceCapabilities
				?.firesTouchEvents
		) return;
		const r = canvas.getBoundingClientRect(), x = event.clientX - r.left, y = event.clientY - r.top;
		if ( event.button === 0 && !blocksUi( ...uiPoint( event ) ) && r.width > 0 && r.height > 0 ) {
			onWorldClick( x / r.width, y / r.height, { double: true, shift: event.shiftKey, alt: event.altKey } );
		}
	}, { signal: lifetime.signal } );
	canvas.addEventListener( "pointercancel", event => {
		if ( event.pointerType === "touch" ) touchCamera.up( event.pointerId );
		uiPointer = false;
		playerMenuPress = null;
		playerActionPress.cancel();
		onInput( { kind: "release", timeMs: timeMs() } );
	}, { signal: lifetime.signal } );
	const layoutKeys = createLayoutKeys();
	let altDigitsClaimed = false; // Port-only, not native (v1.696 interface, #5118): second-bar shortcuts.
	window.addEventListener( "keydown", event => {
		// Port-only, not native (v1.696 interface, #5118): suppress browser shortcuts while the second bar owns them.
		if ( altDigitsClaimed && event.altKey && /^Digit[0-9]$/.test( event.code ) ) event.preventDefault();
		if (
			/^F([1-9]|1[0-2])$/.test( event.code ) && event.code !== "F5" && event.code !== "F11" &&
			event.code !== "F12"
		) event.preventDefault();
	}, { signal: lifetime.signal, capture: true } );
	window.addEventListener( "keydown", event => {
		if ( !event.code || event.isComposing || event.keyCode === 229 ) return;
		// An update can replace the focused button and leave the body as the
		// event target. Let Escape close only the active tavern dialog.
		if ( document.querySelector( "#gull-match[open], #silk[open]" ) ) return;
		// The update prompt holds the keys; Enter reaches its Refresh button.
		if ( updateNoticeShown !== "none" ) return;
		// A letter is the one the layout prints on the key, as native VKs are.
		const code = layoutKeys.down( event.code, event.key ), vk = virtualKey( code );
		if (
			(vk && bindings.keys.includes( vk )) ||
			(/^F([1-9]|1[0-2])$/.test( event.code ) && event.code !== "F5" && event.code !== "F11" &&
				event.code !== "F12")
		) event.preventDefault();
		if ( !event.repeat ) onGesture();
		if ( !event.repeat ) {
			onUi( {
				kind: "key",
				code,
				shift: event.shiftKey,
				ctrl: event.ctrlKey,
				space: layoutKeys.held( "Space" ),
				...(event.altKey ? { alt: true } : {}) // Port-only, not native (v1.696 interface, #5118): second-bar modifier.
			} );
		}
		if ( !event.repeat ) {
			onInput( { kind: "key", code, down: true, timeMs: timeMs() } );
		}
	}, { signal: lifetime.signal } );
	window.addEventListener(
		"keyup",
		event => {
			if ( !event.code ) return;
			onInput( { kind: "key", code: layoutKeys.up( event.code, event.key ), down: false, timeMs: timeMs() } );
		},
		{ signal: lifetime.signal }
	);
	window.addEventListener( "blur", () => {
		layoutKeys.clear();
		uiPointer = false;
		touchCamera.reset();
		uiTouches.clear();
		onInput( { kind: "release", timeMs: timeMs() } );
	}, { signal: lifetime.signal } );
	canvas.addEventListener( "wheel", event => {
		event.preventDefault();
		if ( blocksUi( ...uiPoint( event ) ) ) return;
		onInput( { kind: "wheel", delta: cameraWheelDelta( event ), timeMs: timeMs() } );
	}, { signal: lifetime.signal, passive: false } );
	const viewport = { width: 1, height: 1 }, uiViewport = { width: 1, height: 1 };
	/*
	================
	readViewport

	The device pixels the canvas covers: a chosen screen size changes the
	canvas CSS box (layoutCanvas), never the backing store's sharpness.
	================
	*/
	function readViewport() {
		if ( pendingRefitFrames > 0 ) {
			const now = performance.now();
			if ( !refitFrameStepped || now - lastRefitAt >= 4 ) {
				pendingRefitFrames--;
				lastRefitAt = now;
				refitFrameStepped = true;
				resizeCanvas( false );
				// Settle spent: keyboard/pinch changes use the layout viewport again.
				if ( pendingRefitFrames === 0 ) pinVisualViewport = false;
			}
		}
		const fit = fitCanvasViewport( window, video.displaySize, pinVisualViewport ), box = canvasSize();
		const width = fit.pinned || box.width <= 0 ? fit.width : box.width,
			height = fit.pinned || box.height <= 0 ? fit.height : box.height;
		// Clamped to what the device can configure (#4028).
		const full = Math.max( 1, Math.round( width * devicePixelRatio ) ),
			surface = surfaceSize( full, Math.max( 1, Math.round( height * devicePixelRatio ) ) );
		viewport.width = surface.width;
		viewport.height = surface.height;
		surfacePixelRatio = devicePixelRatio * surface.width / full;
		return viewport;
	}
	return {
		displayScale,
		quickbar: createQuickbarPlatform( lifetime.signal, message => {
			status.value = message;
		} ),
		saveExperimentalOptions,
		/*
		================
		claimAltDigits
		================
		*/
		claimAltDigits( on: boolean ) {
			// Port-only, not native (v1.696 interface, #5118): reserve Alt digits only while owned.
			altDigitsClaimed = on;
		},
		// Port-only (#3531): the Unique Status window's notify book.
		uniqueNotifyBook: () => uniqueNotify,
		/*
		================
		saveUniqueNotify

		One character's saved notify list joins the book and persists.
		================
		*/
		saveUniqueNotify( character: string, value: UniqueNotifySettings ) {
			if ( !character ) return;
			// Re-read before writing (#4433): the website's /uniques
			// page writes the same record, and writing this tab's
			// stale in-memory book would silently erase its saves.
			uniqueNotify = uniqueNotifySavedBook( storedUniqueNotifyBook(), character, value );
			try {
				localStorage.setItem( uniqueNotifyKey, JSON.stringify( uniqueNotify ) );
			} catch ( error ) {
				status.value = "Unique notify list could not be saved: " + String( error );
			}
		},
		serverMissionGaugeBook: () => serverMissionGauge,
		/*
		================
		saveServerMissionGauge

		One character's hide or restore joins the book and persists.
		================
		*/
		saveServerMissionGauge( character: string, hidden: boolean ) {
			if ( !character ) return;
			serverMissionGauge = serverMissionGaugeSavedBook( storedServerMissionGaugeBook(), character, hidden );
			try {
				localStorage.setItem( serverMissionGaugeKey, JSON.stringify( serverMissionGauge ) );
			} catch ( error ) {
				status.value = "Server Mission gauge choice could not be saved: " + String( error );
			}
		},
		/*
		================
		saveCameraWaypoints

		The UI bridge owns the DOM write behind /cwsave's download (#1716).
		================
		*/
		saveCameraWaypoints( text: string ) {
			bridge.saveCameraWaypoints( text );
		},
		/*
		================
		pickCrestImage

		The UI bridge owns the DOM pick behind the crest register (#2282).
		================
		*/
		pickCrestImage() {
			return bridge.pickCrestImage();
		},
		/*
		================
		saveVideoOptions
		================
		*/
		saveVideoOptions( value: VideoOptions ) {
			const next = videoOptions( value );
			localStorage.setItem( videoKey, JSON.stringify( next ) );
			video = next;
			layoutCanvas();
			onUi( { kind: "video-preferences", value: next } );
		},
		/*
		================
		saveWindowPositions

		6A01B0 writes Settingwndpos.dat at logout and restart.
		================
		*/
		saveWindowPositions( value: WindowPositions ) {
			try {
				// 6A01B0 stores the video mode's integer extents; a fractional
				// UI viewport rounds to them, and a bad record only reports.
				const saved = windowPositions( {
					...value,
					width: Math.round( value.width ),
					height: Math.round( value.height )
				} );
				localStorage.setItem( windowPositionsKey, JSON.stringify( saved ) );
			} catch ( error ) {
				status.value = "Window positions could not be saved: " + String( error );
			}
		},
		/*
		================
		saveQuickslotOptions
		================
		*/
		saveQuickslotOptions( value: ExtendedQuickslotOptions ) {
			const next = extendedQuickslotOptions( value );
			localStorage.setItem( quickslotKey, JSON.stringify( next ) );
			onUi( { kind: "quickslot-preferences", value: next } );
		},
		/*
		================
		saveInputOptions
		================
		*/
		saveInputOptions( value: InputOptions ) {
			const next = inputOptions( value );
			localStorage.setItem( inputKey, JSON.stringify( next ) );
			bindings = next;
			onUi( { kind: "input-preferences", value: next } );
		},
		/*
		================
		saveSightMode
		================
		*/
		saveSightMode( value: SightMode ) {
			const next = sightMode( value );
			localStorage.setItem( cameraKey, JSON.stringify( next ) );
			onUi( { kind: "camera-preferences", value: next } );
		},
		/*
		================
		saveAudioOptions
		================
		*/
		saveAudioOptions( value: AudioOptions ) {
			const next = audioOptions( value );
			localStorage.setItem( audioKey, JSON.stringify( next ) );
			onUi( { kind: "audio-preferences", value: next } );
		},
		/*
		================
		saveChatBlocks
		================
		*/
		saveChatBlocks( value: readonly string[] ) {
			const next = chatBlocks( value );
			localStorage.setItem( blockKey, JSON.stringify( next ) );
			onUi( { kind: "chat-blocks", value: next } );
		},
		/*
		================
		chatHistory

		The lines the browser kept for one scope (chat-history.ts),
		re-read so another tab's saves are honoured.
		================
		*/
		chatHistory( scope: string ) {
			return storedChatHistoryBook()[scope] ?? [];
		},
		/*
		================
		tabCharacter

		The character this tab last entered (#5496), or undefined when
		the tab never entered one or storage refused.
		================
		*/
		tabCharacter() {
			try {
				return sessionStorage.getItem( TAB_CHARACTER_KEY ) || undefined;
			} catch {
				return undefined;
			}
		},
		/*
		================
		saveTabCharacter

		The mark is the tab's own (sessionStorage), so it survives the
		tab's reload and never reaches another tab (#5496). A tab that
		cannot keep it simply gets character select after a restore.
		================
		*/
		saveTabCharacter( name: string ) {
			try {
				sessionStorage.setItem( TAB_CHARACTER_KEY, name );
			} catch {
				// Character select is the safe side of a refused store.
			}
		},
		/*
		================
		v1696Quickslots
		================
		*/
		v1696Quickslots( scope: string ) {
			// Port-only, not native (v1.696 interface, #5118): read only on demand.
			return storedV1696QuickslotBook()[scope] ?? null;
		},
		/*
		================
		saveV1696Quickslots
		================
		*/
		saveV1696Quickslots( scope: string, value: unknown ) {
			// Port-only, not native (v1.696 interface, #5118): preserve other character scopes.
			try {
				const book = storedV1696QuickslotBook();
				book[scope] = v1696QuickslotRecord( value );
				localStorage.setItem( V1696_QUICKSLOT_KEY, JSON.stringify( book ) );
			} catch ( error ) {
				status.value = "Quickslots could not be saved: " + String( error );
			}
		},
		/*
		================
		saveChatHistory

		One scope's presented log joins the stored book; the save
		re-reads first (#4433), so it never erases another scope or
		another tab's newer record.
		================
		*/
		saveChatHistory( scope: string, lines: readonly import("@/engine/contracts/gameplay").ChatLine[] ) {
			chatHistory = chatHistorySavedBook( storedChatHistoryBook(), scope, storedChatLines( lines ) );
			try {
				localStorage.setItem( chatHistoryKey, JSON.stringify( chatHistory ) );
			} catch ( error ) {
				status.value = "Chat history could not be saved: " + String( error );
			}
		},
		/*
		================
		saveGameOptions
		================
		*/
		saveGameOptions( value: GameOptions ) {
			const next = gameOptions( value ), change = next.windowMode !== preferences.windowMode;
			publishPreferences( next );
			if ( !change || displayRequest ) return;
			const target = document.documentElement;
			if ( next.windowMode && !document.fullscreenElement || !next.windowMode && document.fullscreenElement ) {
				return;
			}
			displayRequest = true;
			try {
				const request = next.windowMode ? document.exitFullscreen() : target.requestFullscreen();
				void request.catch( error => {
					if ( !lifetime.signal.aborted ) {
						status.value = "Display mode could not be changed: " + String( error );
					}
				} ).finally( () => {
					displayRequest = false;
					syncDisplay();
				} );
			} catch ( error ) {
				displayRequest = false;
				status.value = "Display mode could not be changed: " + String( error );
				syncDisplay();
			}
		},
		canvas,
		presentWorldCursor: cursor.world,
		setCursorVisible: cursor.setVisible,
		/*
		================
		presentTelemetry
		================
		*/
		presentTelemetry: telemetry.present,
		setMovementDump: telemetry.setMovementDump,
		setAssetDump: telemetry.setAssetDump,
		diagnosticsActive: telemetry.active,
		setKeepAwake: keepAwake.set,
		/*
		================
		presentUi
		================
		*/
		presentUi( state ) {
			lastUi = state;
			bridge.present( state );
			if ( titleCredit && titleCredit.hidden === !!state.titleCredit ) titleCredit.hidden = !state.titleCredit;
			featuresMenu.present( state.featureMenu );
			attendanceNoticeBox.present( state.attendanceNotice );
			if ( fpsChip ) {
				const visibility = state.hudToolsHidden ? "hidden" : "";
				if ( fpsChip.style.visibility !== visibility ) fpsChip.style.visibility = visibility;
				const scale = displayScale(),
					right = state.hudCorner ? Math.max( 4, canvasSize().width - state.hudCorner[0] * scale + 6 ) : 8,
					top = state.hudCorner ?
						Math.max( 4, Math.max( state.hudCorner[1], state.hudToolsTop ?? 0 ) * scale ) :
						8;
				// Write only changes: a style write invalidates layout every publication.
				if ( fpsChip.style.right !== right + "px" ) {
					fpsChip.style.right = right + "px";
					fpsChip.style.setProperty( "--telemetry-right", right + "px" );
				}
				if ( fpsChip.style.top !== top + "px" ) {
					fpsChip.style.top = top + "px";
					fpsChip.style.setProperty( "--telemetry-top", top + "px" );
				}
			}
			if ( loading ) {
				const active = String( !!(state.loading || state.loadingVisible) ),
					error = String( !!state.loadingError ),
					hidden = String( !(state.loading || state.loadingVisible) );
				const native = String( !state.loading && !!state.loadingVisible );
				if ( skip?.isConnected && (native === "true" || active === "false") ) skip.parentElement?.remove();
				if ( loading.dataset.native !== native ) loading.dataset.native = native;
				if ( loading.dataset.active !== active ) loading.dataset.active = active;
				if ( loading.dataset.error !== error ) loading.dataset.error = error;
				if ( loading.getAttribute( "aria-hidden" ) !== hidden ) loading.setAttribute( "aria-hidden", hidden );
			}
			if ( loading instanceof HTMLElement && state.loadingProgress !== undefined ) {
				const progress = String( Math.max( 0, Math.min( 1, state.loadingProgress ) ) );
				if ( loading.style.getPropertyValue( "--loading-progress" ) !== progress ) {
					loading.style.setProperty( "--loading-progress", progress );
				}
			}
			if ( loadingLabel && (state.loading || state.loadingVisible || state.loadingError) ) {
				const label = state.loadingError ? "Unable to finish loading" : "Preparing your journey";
				if ( loadingLabel.textContent !== label ) loadingLabel.textContent = label;
			}
			loadingState = {
				active: !!(state.loading || state.loadingVisible),
				error: state.loadingError ?? null,
				step: state.loadingStatus ?? "Starting Silkroad Online"
			};
			refreshLoadingDetail( performance.now(), true );
		},
		/*
		================
		presentLoading
		================
		*/
		presentLoading( state ) {
			const progress = state.progress, now = performance.now();
			if (
				progress && progress.filesActive > 0 &&
				(!assetProgress?.filesActive || progress.filesReady !== assetProgress.filesReady)
			) {
				bytesGrewAt = now;
			}
			if ( progress && (progress.bytesRead ?? progress.bytesReceived) !== bytesSeen ) {
				bytesSeen = progress.bytesRead ?? progress.bytesReceived;
				bytesGrewAt = now;
			}
			assetProgress = progress;
			refreshLoadingDetail( now );
			if ( !transfer ) return;
			const changed = transfer.hidden === state.visible;
			transfer.hidden = !state.visible;
			if ( !state.visible || !changed && now - transferAt < 250 ) return;
			transferAt = now;
			transferText( "title", state.title );
			const p = state.progress;
			transfer.dataset.connecting = String( !p );
			transferText(
				"file",
				p?.currentFile ?
					decodeURIComponent( p.currentFile ).split( "/" ).at( -1 )! :
					p ?
					"Preparing graphics and checking cached files" :
					"Waiting for the server to accept your connection"
			);
			transferText( "bytes", p ? `${(p.bytesReceived / 1e6).toFixed( 1 )} MB` : "—" );
			transferText(
				"speed",
				p && p.filesActive && p.bytesPerSecond > 0 ? `${(p.bytesPerSecond / 1e6).toFixed( 1 )} MB/s` : "—"
			);
			transferText( "files", p ? String( p.filesReady ) : "—" );
			transferText( "cache", p ? String( p.cacheHits ) : "—" );
			transferText(
				"queue",
				p ?
					p.filesActive ?
						`${p.filesActive} files being prepared · more may be discovered` :
						"Downloads settled · preparing the scene" :
					"Your character stays here until the server is ready"
			);
		},
		canvasSize,
		/*
		================
		readUiViewport

		Keep fractional logical extents when the backing size is odd; rounding
		them would stretch every glyph by a noninteger number of physical pixels.
		================
		*/
		readUiViewport() {
			const physical = readViewport(), scale = uiPixelScale() * uiScaleFactor( experimental );
			uiViewport.width = physical.width / scale;
			uiViewport.height = physical.height / scale;
			return uiViewport;
		},
		readViewport,
		/*
		================
		report
		================
		*/
		report( text, error ) {
			if ( status.textContent !== text ) status.textContent = text;
			if ( /^(Runtime|Renderer|Simulation) failed/.test( text ) ) {
				console.error( "[SRO runtime] " + text, ...(error === undefined ? [] : [ error ]) );
				if ( loading ) {
					loading.dataset.active = "true";
					loading.dataset.error = "true";
					loading.setAttribute( "aria-hidden", "false" );
				}
				if ( loadingLabel ) loadingLabel.textContent = "Unable to finish loading";
				if ( loadingDetail ) loadingDetail.textContent = text;
			}
		},
		/*
		================
		runningEntry
		================
		*/
		runningEntry() {
			// Only a release build loads a content-hashed entry; a development
			// server's /src/bootstrap.ts has nothing to compare against.
			if ( import.meta.env.MODE !== "beta" ) return null;
			const src = document.querySelector( 'script[type="module"][src]' )?.getAttribute( "src" );
			return src ? new URL( src, location.origin ).pathname : null;
		},
		/*
		================
		visibilityReturned
		================
		*/
		visibilityReturned() {
			refitFrameStepped = false;
			const returned = visibleAgain;
			visibleAgain = false;
			return returned;
		},
		/*
		================
		connectionReturned
		================
		*/
		connectionReturned() {
			const returned = onlineAgain;
			onlineAgain = false;
			return returned;
		},
		/*
		================
		presentUpdate
		================
		*/
		presentUpdate( requested ) {
			// An outdated page cannot keep playing (its next scene may name files
			// the release replaced), so the prompt covers the game and takes the
			// keys. A page still in session reloads on the player's click; a
			// refused one reloads itself once, unless it already did moments ago
			// (a cache that still serves the old page), when it offers the click.
			// Called every frame: write only a change. Assigning hidden, even to its
			// current value, invalidates style (1.8 ms a frame in a trace).
			const notice = requested === "reload" && !takeReleaseReload( Date.now() ) ? "newer" : requested;
			if ( notice === updateNoticeShown ) return;
			const wasShown = updateNoticeShown !== "none";
			updateNoticeShown = notice;
			if ( notice === "reload" ) {
				location.reload();
				return;
			}
			if ( updateNotice ) updateNotice.hidden = notice === "none";
			if ( notice === "none" ) return;
			if ( updateText ) updateText.textContent = UPDATE_NOTICE_TEXT[notice];
			if ( updateButton ) updateButton.hidden = notice !== "newer";
			if ( !wasShown ) {
				uiPointer = false;
				onInput( { kind: "release", timeMs: timeMs() } );
			}
			if ( notice === "newer" ) updateButton?.focus();
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			touchCamera.reset();
			uiTouches.clear();
			canvas.style.touchAction = previousTouchAction;
			densityQuery.removeEventListener( "change", densityChanged );
			lastUi = null;
			canvasObserver?.disconnect();
			lifetime.abort();
			bridge.dispose();
			cursor.dispose();
			telemetry.dispose();
			keepAwake.dispose();
		}
	};
}
