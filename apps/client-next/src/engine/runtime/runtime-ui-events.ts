/*
===========================================================================

runtime-ui-events.ts - where an interface event goes

The interface reports every press, edit and saved preference as one event.
Preferences reach the owners they configure (frame limit, renderer,
input, assets, characters, audio, the worker's session); the title
screens' buttons reach the frontend; the rest goes on to the interface
itself, which then steps at once (native-cadence.ts).

The video preferences' effect detail and fortress clothes are kept here
for the character presentation, which reads them every frame.

===========================================================================
*/
import type { SessionCommand } from "@/engine/contracts/session";
import type { UiEvent } from "@/engine/contracts/ui";
import type { AudioOptions } from "@/engine/foundation/audio/options";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import type { SightMode } from "@/engine/foundation/rendering/camera-options";
import type { VideoOptions } from "@/engine/foundation/rendering/video-options";
import {
	experimentalGameplay,
	type ExperimentalOptions,
	experimentalVideo,
	type ExperimentalVideo
} from "@/engine/foundation/ui/experimental-options";
import type { InputOptions } from "@/engine/foundation/ui/input-options";

// The video record's effect detail (records[active][13]) and its default.
const EFFECT_DETAIL_RECORD = 13;
const DEFAULT_EFFECT_DETAIL = 2;
// The video record's fortress clothes (records[active][15]); 1 is normal.
const FORTRESS_CLOTHES_RECORD = 15;
const FORTRESS_CLOTHES_NORMAL = 1;
// The input record's drop-names and blind (V) bindings.
const DROP_NAMES_KEY = 10;
const BLIND_KEY = 30;
// The title screens' ids a click sound answers, by kind.
const CHARACTER_PREFIX = "character:";
const CREATE_PREFIX = "create:";
const DOCK_WARNING_PREFIX = "dock:warning";
const CLICKED_IDS: ReadonlySet<string> = new Set( [
	"frontend:create",
	"frontend:leave",
	"frontend:race-europe",
	"frontend:race-china",
	"frontend:back",
	"dock:back",
	"dock:delete",
	"dock:restore"
] );

type InputKey = InputOptions["keys"][number];

/*
================
UiEventPorts

The owners each event configures or drives.
================
*/
export type UiEventPorts = {
	setFrameLimit( limit: VideoOptions["frameLimit"] ): void;
	videoOptions( value: VideoOptions ): void;
	mouseMode( mode: InputOptions["mouseMode"] ): void;
	dropNameBinding( key: InputKey ): void;
	blindBinding( key: InputKey ): void;
	sight( value: SightMode ): void;
	rendererExperimental( value: ExperimentalVideo ): void;
	hdTextures( enabled: boolean ): void;
	zoomRail( capped: boolean ): void;
	dungeonFootsteps( enabled: boolean ): void;
	wholeGameInstall( enabled: boolean ): void;
	replayRecorder( enabled: boolean ): void;
	otherPlayerEffects( value: ExperimentalOptions["otherPlayerEffects"] ): void;
	audioOptions( value: AudioOptions ): void;
	gameOptions( value: GameOptions ): void;
	session( command: SessionCommand ): void;
	retryWorld(): void;
	flowerArmed(): boolean;
	// A spectator's flight key, kept from the interface's shortcuts.
	spectatorFlies( code: string ): boolean;
	uiClick(): void;
	reveal(): void;
	create(): void;
	leave(): void;
	chooseRace( race: 0 | 1 ): void;
	creationAction( id: string, value?: string ): void;
	back(): void;
	deselect(): void;
	dialogAction( id: string ): void;
	select( name: string ): void;
	forward( event: UiEvent ): void;
};

/*
================
createUiEvents
================
*/
export function createUiEvents( ports: UiEventPorts ) {
	let effectDetail = DEFAULT_EFFECT_DETAIL, normalFortressClothes = false;
	let crowdRefresh = false;

	/*
	================
	video
	================
	*/
	function video( value: VideoOptions ) {
		ports.setFrameLimit( value.frameLimit );
		ports.videoOptions( value );
		effectDetail = value.records[value.active][EFFECT_DETAIL_RECORD] ?? DEFAULT_EFFECT_DETAIL;
		normalFortressClothes = value.records[value.active][FORTRESS_CLOTHES_RECORD] === FORTRESS_CLOTHES_NORMAL;
	}

	/*
	================
	experimental

	Port-only rows, live from this save: the zoom rail (off keeps the
	native 150-unit rail) and the crowd step for other players' skill
	effects (#3921) among them.
	================
	*/
	function experimental( value: ExperimentalOptions ) {
		crowdRefresh = value.crowdRefresh;
		ports.rendererExperimental( experimentalVideo( value ) );
		ports.hdTextures( value.hdTextures );
		ports.zoomRail( !value.unlimitedZoom );
		// Port-only, not native (#5802): off keeps DIRT on dungeon floors.
		ports.dungeonFootsteps( value.dungeonFootsteps );
		ports.wholeGameInstall( value.wholeGameInstall );
		// Port-only, custom (#6049): the developer replay recorder.
		ports.replayRecorder( value.replayRecorder );
		ports.otherPlayerEffects( value.otherPlayerEffects );
		ports.session( { kind: "experimental-gameplay", value: experimentalGameplay( value ) } );
	}

	/*
	================
	preferences

	A saved preference, to the owners it configures.
	================
	*/
	function preferences( event: UiEvent ) {
		switch ( event.kind ) {
			case "video-preferences":
				return video( event.value );
			case "input-preferences":
				ports.mouseMode( event.value.mouseMode );
				ports.dropNameBinding( event.value.keys[DROP_NAMES_KEY]! );
				return ports.blindBinding( event.value.keys[BLIND_KEY]! );
			case "camera-preferences":
				return ports.sight( event.value );
			case "experimental-preferences":
				return experimental( event.value );
			case "audio-preferences":
				return ports.audioOptions( event.value );
			case "chat-blocks":
				return ports.session( { kind: "chat-blocks", value: event.value } );
			case "preferences":
				ports.session( { kind: "game-options", value: event.value } );
				return ports.gameOptions( event.value );
		}
	}

	/*
	================
	frontendClick

	A title-screen button a click sound answers.
	================
	*/
	function frontendClick( id: string ) {
		switch ( id ) {
			case "frontend:create":
				return ports.create();
			case "frontend:leave":
				return ports.leave();
			case "frontend:race-europe":
				return ports.chooseRace( 0 );
			case "frontend:race-china":
				return ports.chooseRace( 1 );
			case "frontend:back":
				return ports.back();
			case "dock:back":
				return ports.deselect();
		}
		return id.startsWith( CREATE_PREFIX ) ? ports.creationAction( id ) : ports.dialogAction( id );
	}

	/*
	================
	frontendActivate

	A press on a title screen; true when the frontend took it.
	================
	*/
	function frontendActivate( id: string ): boolean {
		if ( id === "frontend:reveal" ) {
			ports.reveal();
			return true;
		}
		if ( id.startsWith( CHARACTER_PREFIX ) ) {
			ports.select( id.slice( CHARACTER_PREFIX.length ) );
			return true;
		}
		if ( !CLICKED_IDS.has( id ) && !id.startsWith( CREATE_PREFIX ) && !id.startsWith( DOCK_WARNING_PREFIX ) ) {
			return false;
		}
		ports.uiClick();
		frontendClick( id );
		return true;
	}

	/*
	================
	cancelFlower

	Port-only, not native: the platform's secondary button and Escape
	cancel an armed flower placement. The worker owns the arm, so the
	cancel is always safe.
	================
	*/
	function cancelFlower() {
		if ( ports.flowerArmed() ) {
			ports.session( { kind: "gameplay", command: { kind: "summon-flower-cancel" } } );
		}
	}

	/*
	================
	activate

	A press the runtime answers itself; true when it did.
	================
	*/
	function activate( id: string ): boolean {
		if ( id === "world-load-retry" ) {
			ports.retryWorld();
			return true;
		}
		if ( id === "summon-flower-cancel" ) {
			cancelFlower();
			return true;
		}
		return frontendActivate( id );
	}

	/*
	================
	escape

	Port-only, not native: Escape while a flower is armed is the
	placement's cancel alone. The key event does not reach the interface,
	so no window closes and no menu opens. true when it was.
	================
	*/
	function escape(): boolean {
		if ( ports.flowerArmed() ) {
			cancelFlower();
			return true;
		}
		ports.dialogAction( "dock:warning-cancel" );
		return false;
	}

	/*
	================
	creationEdit

	A typed character name or another creation field, once composed.
	================
	*/
	function creationEdit( id: string, value: string, composing: boolean ) {
		if ( composing ) return;
		if ( id === "create:name" ) ports.creationAction( id, value );
		else ports.creationAction( id + ":" + value );
	}

	return {
		/*
		================
		event
		================
		*/
		event( event: UiEvent ) {
			preferences( event );
			if ( event.kind === "activate" && activate( event.id ) ) return;
			if ( event.kind === "key" && event.code === "Escape" && escape() ) return;
			if ( event.kind === "key" && ports.spectatorFlies( event.code ) ) return;
			if ( event.kind === "hover" && event.id?.startsWith( CREATE_PREFIX ) ) {
				ports.creationAction( "create:explain", event.id.split( ":" )[1] );
			}
			if ( event.kind === "edit" && event.id.startsWith( CREATE_PREFIX ) ) {
				creationEdit( event.id, event.value, event.composing );
			}
			ports.forward( event );
		},
		effectDetail: () => effectDetail,
		crowdRefresh: () => crowdRefresh,
		normalFortressClothes: () => normalFortressClothes
	};
}
