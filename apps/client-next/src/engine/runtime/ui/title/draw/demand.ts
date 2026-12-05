/*
===========================================================================

demand.ts - the art a title screen keeps resident for its whole lifetime

The title owns its complete texture set while it is up, including hidden
panels and interaction states: hover must never start a load, and a panel
that opens later (the deletion timer, the warning dialog) finds its art
already resident. The dock and the login screens each name theirs here;
the race table and the creation screens demand only what they draw.

===========================================================================
*/
import type { TitleData, TitleLayout } from "../internal/title-contract";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { LATER_HIDDEN } from "../later-title";
import { demandFaces } from "./button";
import type { TitleFrame } from "./frame";

// The dock's own nodes, drawn or not this frame.
const DOCK_ART = [
	"GDR_STA_WPOPUP",
	"GDR_STA_REMAINTIME",
	"GDR_BTN_DELETE",
	"GDR_BTN_RESTORE",
	"GDR_STA_TITLE",
	"GDR_STA_SCREENUP",
	"GDR_STA_SCREENDOWN",
	"GDR_STA_CHARINFO",
	"GDR_BTN_START",
	"GDR_BTN_BACK2",
	"GDR_BTN_CREATE",
	"GDR_BTN_BACK"
];
// The dock's panels whose every node is demanded.
const DOCK_ART_SECTIONS = [ "Info", "Warning", "Remain" ];
// A node named so is a button: its focus and press faces are demanded too.
const BUTTON_PREFIX = "GDR_BTN_";
// The server list's scroll thumb is a GDR_BTN_ node with a single face.
const SCROLL_THUMB = "GDR_BTN_THUMB";
// The server list's row highlights.
const SERVER_ROW_FACES = [
	nativeImage( "Media/interface/outer/server_select.ddj" ),
	nativeImage( "Media/interface/outer/server_rollover.ddj" )
];

/*
================
TitleScreen

Which screen a phase draws.
================
*/
export type TitleScreen = "creation" | "race" | "dock" | "title";

/*
================
demandScreenArt

The screen's lifetime art, ahead of what the frame draws.
================
*/
export function demandScreenArt( frame: TitleFrame, screen: TitleScreen ) {
	const data = frame.data;
	if ( !data ) return;
	frame.paths.push( data.font.image );
	if ( screen === "dock" ) demandDock( frame, data );
	if ( screen === "title" ) demandTitle( frame, data );
}

/*
================
demandDock
================
*/
function demandDock( frame: TitleFrame, data: TitleData ) {
	for ( const name of DOCK_ART ) {
		const path = frame.nodes?.[name]?.ddj?.publicPath;
		if ( path ) demandNode( frame.paths, path, name.startsWith( BUTTON_PREFIX ) );
	}
	for ( const section of data.dockSections ) demandDockSection( frame, section );
}

/*
================
demandDockSection

Every node of one of the dock's panels, less the ones the later set hides.
================
*/
function demandDockSection( frame: TitleFrame, section: TitleLayout["sections"][number] ) {
	if ( !DOCK_ART_SECTIONS.includes( section.name ) ) return;
	for ( const node of section.nodes ) {
		if ( !node.ddj || (frame.later && LATER_HIDDEN.has( node.name )) ) continue;
		demandNode( frame.paths, node.ddj.publicPath, node.name.startsWith( BUTTON_PREFIX ) );
	}
}

/*
================
demandTitle

The login screen's and the server list's art, and the list's row faces.
================
*/
function demandTitle( frame: TitleFrame, data: TitleData ) {
	frame.paths.push( data.font.image );
	for ( const [name, node] of Object.entries( data.nodes ) ) {
		if ( !node.ddj || (frame.later && LATER_HIDDEN.has( name )) ) continue;
		demandNode( frame.paths, node.ddj.publicPath, name.startsWith( BUTTON_PREFIX ) && name !== SCROLL_THUMB );
	}
	frame.paths.push( ...SERVER_ROW_FACES );
}

/*
================
demandNode
================
*/
function demandNode( paths: string[], path: string, faces: boolean ) {
	paths.push( path );
	if ( faces ) demandFaces( paths, path );
}
