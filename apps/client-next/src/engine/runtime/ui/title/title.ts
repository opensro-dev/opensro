/*
===========================================================================

title.ts - the title, login, server list and character dock screens

Projects the frontend snapshot into GPU quads, labels and interactive
controls, laid out from the native title resources (GDR_* nodes). It holds
only presentation state (fades, the server list slide); the session and the
credentials belong to ui.ts.

This owner loads the resources, picks the screen a phase draws and its
nodes, and hands one frame to that screen's drawer (draw/): the dock,
the race table, the creation screens or the title screen itself.

===========================================================================
*/
import type { AssetOwner } from "@/engine/contracts/assets";
import type { FrontendSnapshot } from "@/engine/contracts/frontend";
import type { TitleData, TitleLayout, TitleView } from "./internal/title-contract";
import { createTitleResources } from "./resources";
import { drawCreation } from "./creation";
import * as v1696Title from "./later-title";
import { drawBars } from "./draw/bars";
import { demandScreenArt, type TitleScreen } from "./draw/demand";
import { drawDock } from "./draw/dock";
import { keepRosterNames } from "./draw/dock-names";
import { fill, newFrame, type TitleFades, type TitleFrame } from "./draw/frame";
import { drawLoginBackdrop } from "./draw/login-backdrop";
import { drawRaceTable } from "./draw/race";
import { advanceServerList } from "./draw/servers";
import { drawTitleScreen } from "./draw/title-screen";

// The phases each screen draws; the rest are the title screen's.
const RACE_PHASES: readonly FrontendSnapshot["phase"][] = [
	"create-arrival",
	"create",
	"create-return",
	"race-zoom",
	"loading-race"
];
const CREATION_PHASES: readonly FrontendSnapshot["phase"][] = [ "loading-create", "customize", "create-exit" ];
const DOCK_PHASES: readonly FrontendSnapshot["phase"][] = [
	"loading-dock",
	"dock-arrival",
	"dock",
	"departing",
	"title-exit",
	"title-logout"
];
// The creation screen fades in from black over its first half second.
const CREATION_FADE_SECONDS = .5;
// The race labels the race table fades.
const RACE_COUNT = 2;

/*
================
TitleResources
================
*/
type TitleResources = ReturnType<typeof createTitleResources>;

/*
================
createTitleUi
================
*/
export function createTitleUi(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string,
	later: () => boolean = () => false,
	font?: { readonly value: TitleData["font"] | null; }
) {
	const resources = createTitleResources( assets, base, font );
	const fades: TitleFades = { list: 0, lastTime: null, names: new Map(), race: new Array( RACE_COUNT ).fill( 0 ) };
	// The last frame rendered: its phase, generation and whether its screen
	// had what it draws from.
	const last: LastRender = { phase: "", generation: -1, ready: false };
	return {
		/*
		================
		step

		Collect metadata independently of title visibility and layout redraws.
		Only render admits new title requests.
		================
		*/
		step() {
			return resources.step( false );
		},
		/*
		================
		message
		================
		*/
		message( value: string ) {
			return v1696Title.titleText( later(), resources.data(), value ) ?? value;
		},
		/*
		================
		catalog
		================
		*/
		catalog( key: string ) {
			return v1696Title.titleText( later(), resources.data(), key ) ?? "";
		},
		/*
		================
		render
		================
		*/
		render( state: FrontendSnapshot, view: TitleView ) {
			const drawn = renderTitle( { resources, fades, later: later() }, state, view );
			last.phase = state.phase;
			last.generation = state.generation;
			last.ready = drawn.ready;
			return drawn;
		},
		/*
		================
		rendered

		True once a frame of this phase and generation was rendered with its
		screen's data: its image demand is then the screen's whole demand.
		================
		*/
		rendered( phase: string, generation: number ) {
			return last.ready && last.phase === phase && last.generation === generation;
		},
		/*
		================
		dispose
		================
		*/
		dispose() {
			resources.dispose();
		}
	};
}

/*
================
LastRender
================
*/
interface LastRender {
	phase: string;
	generation: number;
	ready: boolean;
}

/*
================
TitleOwner

What one render reads of the owner: its resources, its fades and whether
the v1.696 interface option is on.
================
*/
interface TitleOwner {
	readonly resources: TitleResources;
	readonly fades: TitleFades;
	readonly later: boolean;
}

/*
================
renderTitle

One title frame. Port-only, not native (v1.696 interface, #5118): later
metadata is admitted only during rendering.
================
*/
function renderTitle( owner: TitleOwner, state: FrontendSnapshot, view: TitleView ) {
	const resources = owner.resources;
	resources.step( true, owner.later );
	const later = v1696Title.laterTitle( owner.later, state.phase, resources.data() ),
		data = v1696Title.laterTitleData( resources.data(), later ),
		screen = screenOf( state.phase );
	keepRosterNames( owner.fades, screen === "dock", view.roster ?? [] );
	const frame = newFrame( {
		state,
		view,
		data,
		later,
		nodes: screenNodes( data, screen, state ),
		fades: owner.fades
	} );
	advanceServerList( frame );
	demandScreenArt( frame, screen );
	if ( screen === "title" && state.skippedIntro ) drawLoginBackdrop( frame );
	drawBars( frame );
	const error = resources.error();
	if ( screen === "creation" ) return drawCreationScreen( frame, error );
	if ( screen === "race" && frame.data ) {
		drawRaceTable( frame );
		return output( frame, true, error );
	}
	if ( screen === "dock" && frame.data ) {
		drawDock( frame );
		return output( frame, true, error );
	}
	drawTitleScreen( frame );
	return output( frame, !!frame.data, error );
}

/*
================
screenOf
================
*/
function screenOf( phase: FrontendSnapshot["phase"] ): TitleScreen {
	if ( CREATION_PHASES.includes( phase ) ) return "creation";
	if ( RACE_PHASES.includes( phase ) ) return "race";
	return DOCK_PHASES.includes( phase ) ? "dock" : "title";
}

/*
================
screenNodes

The layout a screen draws from: the chosen race's creation layout, the
dock's (the race table shares it), or the title's.
================
*/
function screenNodes( data: TitleData | null, screen: TitleScreen, state: FrontendSnapshot ) {
	if ( screen === "creation" ) return data?.creation[state.race ?? 0]?.controlsByName;
	return screen === "dock" || screen === "race" ? data?.dockNodes : data?.nodes;
}

/*
================
output
================
*/
function output( frame: TitleFrame, ready: boolean, error: string | null ) {
	const { quads, controls, paths, labels } = frame;
	return { quads, controls, paths, labels, ready, error };
}

/*
================
drawCreationScreen

The creation screens draw over the bars, which move to the background
layer; the screen is ready once its race's layout has loaded.
================
*/
function drawCreationScreen( frame: TitleFrame, error: string | null ) {
	const { state, quads } = frame;
	for ( let i = 0; i < quads.length; i++ ) quads[i] = { ...quads[i]!, layer: "background" };
	const layout = frame.data?.creation[state.race ?? 0];
	if ( layout && state.creation ) drawCreationLayout( frame, layout, state.creation );
	drawCreationFade( frame );
	return output( frame, !!layout, error );
}

/*
================
drawCreationLayout
================
*/
function drawCreationLayout(
	frame: TitleFrame,
	layout: TitleLayout,
	creation: NonNullable<FrontendSnapshot["creation"]>
) {
	const data = frame.data!;
	const drawn = drawCreation( layout, data.font, data.text, creation, frame.view.input, {
		w: frame.w,
		h: frame.h,
		interactive: frame.state.phase === "customize"
	} );
	frame.quads.push( ...drawn.quads );
	frame.controls.push( ...drawn.controls );
	frame.paths.push( ...drawn.paths );
}

/*
================
drawCreationFade

Black while the screen loads, a fade on leaving or on an accepted
character, and the opening fade in from black.
================
*/
function drawCreationFade( frame: TitleFrame ) {
	const { state, full } = frame, phase = state.phase;
	if ( phase === "loading-create" ) return fill( frame, full );
	if ( phase === "create-exit" ) return fill( frame, full, state.alpha );
	if ( state.creation?.phase === "accepted" ) return fill( frame, full, state.creation.alpha );
	if ( state.elapsed < CREATION_FADE_SECONDS ) fill( frame, full, 1 - state.alpha );
}
