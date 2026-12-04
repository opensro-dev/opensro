/*
===========================================================================

v1696-guild-relations.ts - later union, hostile guild and war views

These pages consume the existing social and guild-war owners' ordered rows
and selection. Their controls retain the v1.150 router's interaction ids.

===========================================================================
*/
import type { UiRect } from "@/engine/contracts/ui";
import { WAR_UNLIMITED, warScoreLimits } from "@/engine/foundation/gameplay/guild-war";
import {
	guildSelf,
	type GuildMember,
	type GuildWar,
	type SocialState
} from "@/engine/foundation/gameplay/social-roster";
import {
	allianceButtons,
	allianceGuildCountText,
	allianceLeader,
	allianceMemberCountText
} from "@/engine/foundation/ui/alliance-guild";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import type { UiFrame } from "../frame/frame-contract";
import type { ResLayoutWindow } from "../res-layout/res-layout";

// guild_r_ko.2dt and guild_w_ko.2dt: row keys in ascending y order.
const UNION_ROWS = [
	"86/271",
	"86/275",
	"86/279",
	"86/283",
	"86/287",
	"86/291",
	"86/295",
	"86/299",
	"86/303",
	"86/307",
	"86/311",
	"86/315",
	"86/319"
] as const;
const HOSTILE_ROWS = [
	"2000/225",
	"2000/231",
	"2000/235",
	"2000/239",
	"2000/243",
	"2000/247",
	"2000/255",
	"2000/259",
	"2000/263",
	"2000/267",
	"2000/268"
] as const;
const WAR_ROWS = [ "257", "522", "524", "526", "530", "528", "532" ] as const;
const CONTRIBUTION_ROWS = [ "250", "506", "510", "514", "515", "516" ] as const;
const HOSTILE_VISIBLE = HOSTILE_ROWS.length;
const WAR_VISIBLE = WAR_ROWS.length;
const CONTRIBUTION_VISIBLE = CONTRIBUTION_ROWS.length;
// Thumb travel: each scroll bar's authored height less its two 16 px arrows
// (guild_r_ko 2000/61 is 254 high, guild_w_ko 246 is 114, 256 is 115).
const HOSTILE_TRACK = 222;
const WAR_TRACK = 82;
const CONTRIBUTION_TRACK = 83;
const WAR_TAB = 2; // The guild window's war tab; the hostile list is on the relations tab.
const SCROLL_ARROW = 16;
const TIME_MINUTE = 60;
const TIME_HOUR = 3600;
const TIME_PAD = 2;
const SELECTED_TINT = [ 1, 1, 1, 1 ] as const;
const UNSELECTED_TINT = [ .75, .75, .75, 1 ] as const;
const DISABLED_TINT = [ .5, .5, .5, 1 ] as const;

/*
================
V1696GuildRelationsInput

Rows are already ordered by the existing union and war HUD owners.
================
*/
export interface V1696GuildRelationsInput {
	readonly social: SocialState | null | undefined;
	readonly socialMember: number;
	readonly countries: Readonly<Record<number, number>>;
	readonly unionRows: NonNullable<SocialState["alliances"]>;
	readonly warRows: readonly GuildWar[];
	readonly warMembers: readonly (GuildMember & { readonly rank: number; })[];
	readonly warState: {
		readonly relation: number;
		readonly selected: number;
		readonly offset: number;
		readonly contributionOffset: number;
	};
	readonly copy: ( key: string ) => string;
}

/*
================
RelationsView
================
*/
interface RelationsView {
	readonly frame: UiFrame;
	readonly window: ResLayoutWindow;
	readonly origin: readonly [number, number];
	readonly input: V1696GuildRelationsInput;
}

/*
================
rect
================
*/
function rect( view: RelationsView, key: string ): UiRect {
	const r = view.window.control( key )!.rect, root = view.window.layout.root.rect;
	return [ view.origin[0] + r[0] - root[0], view.origin[1] + r[1] - root[1], r[2], r[3] ];
}

/*
================
child
================
*/
function child( view: RelationsView, parent: string, id: number ): string {
	return view.window.control( parent )!.children.find( key => view.window.control( key )?.id === id )!;
}

/*
================
raceImage

The race mark follows the same country lookup as v1.150.
================
*/
function raceImage( view: RelationsView, key: string, model: number ) {
	const country = view.input.countries[model] === 1 ? "europe" : "china";
	view.window.setImage( key, "interface/ifcommon/com_kindred_" + country + "16.ddj" );
}

/*
================
button
================
*/
function button( view: RelationsView, key: string, id: string, disabled = false, selected?: boolean ) {
	const node = view.window.control( key )!, r = rect( view, key );
	const label = view.input.copy( node.textKey );
	view.window.setStates( key, {
		focus: !disabled && view.frame.hover === id,
		press: !disabled && view.frame.pressed === id && view.frame.hover === id
	} );
	view.window.setTint( key, disabled ? DISABLED_TINT : null );
	view.frame.controls.push( { id, label, rect: r, kind: "button", disabled, selected } );
	view.frame.quads.push(
		...view.frame.text.quads( label, r, view.frame.full, view.frame.white, {
			hAlign: 1,
			vAlign: 1,
			overflow: "clip"
		} )
	);
}

/*
================
v1696WarScroll

The later war lists' visible rows and thumb travel, for the v1.150 war
scroll routes: the enemy list (hostile on the relations tab, wars on the war
tab) or the war tab's contribution list.
================
*/
export function v1696WarScroll( target: "enemies" | "members", tab: number ): { visible: number; track: number; } {
	if ( target === "members" ) return { visible: CONTRIBUTION_VISIBLE, track: CONTRIBUTION_TRACK };
	if ( tab === WAR_TAB ) return { visible: WAR_VISIBLE, track: WAR_TRACK };
	return { visible: HOSTILE_VISIBLE, track: HOSTILE_TRACK };
}

/*
================
row
================
*/
function row(
	view: RelationsView,
	key: string,
	entry: { readonly id: number; readonly name: string; } | undefined,
	id: string,
	selected: boolean
) {
	const win = view.window;
	win.show( key );
	for ( const name of win.control( key )!.children ) win.show( name, !!entry );
	win.setTint( key, null );
	if ( !entry ) return;
	// Inference: the brighter bar denotes selection without a traced select face.
	win.setTint( key, selected ? SELECTED_TINT : UNSELECTED_TINT );
	view.frame.controls.push( {
		id: id + entry.id,
		label: entry.name,
		rect: rect( view, key ),
		kind: "button",
		selected
	} );
}

/*
================
scrollbar
================
*/
function scrollbar( view: RelationsView, key: string, id: string, total: number, visible: number, offset: number ) {
	const r = rect( view, key );
	view.window.hide( key );
	const bar = chatScrollbar(
		id,
		[ r[0], r[1] + SCROLL_ARROW, r[2], Math.max( 0, r[3] - 2 * SCROLL_ARROW ) ],
		total,
		visible,
		Math.max( 0, total - visible - offset ),
		view.frame.resources.size,
		view.frame.full,
		view.frame.hover,
		view.frame.pressed
	);
	view.frame.quads.push( ...bar.quads );
	view.frame.paths.push( ...bar.paths );
	view.frame.controls.push( ...bar.controls );
}

/*
================
unionRow
================
*/
function unionRow(
	view: RelationsView,
	key: string,
	entry: V1696GuildRelationsInput["unionRows"][number] | undefined
) {
	row( view, key, entry, "social-member:", !!entry && entry.id === view.input.socialMember );
	if ( !entry ) return;
	view.window.setText( child( view, key, 127 ), entry.name );
	view.window.setText( child( view, key, 128 ), String( entry.level ) );
	view.window.hide( child( view, key, 131 ) );
}

/*
================
unionPage
================
*/
function unionPage( view: RelationsView ) {
	const input = view.input, win = view.window, rows = input.unionRows;
	const leader = allianceLeader( input.social ), selected = rows.find( item => item.id === input.socialMember );
	const armed = allianceButtons( input.social );
	for ( const key of [ "86/174", "86/175", "86/176", "86/177", "86/178", "86/179", "86/149", "86/151", "86/158" ] ) {
		win.show( key, !!leader );
	}
	for ( const key of [ "86/152", "86/153", "86/155", "86/156", "86/159", "86/160", "86/161", "86/162", "86/148" ] ) {
		win.show( key, !!selected );
	}
	win.show( "86/137", !leader );
	win.show( "86/136", !selected );
	win.setText( "86/137", input.copy( "UIIT_STT_NOT_EXIST_GUILD_RESPECT_ALLY" ) );
	win.setText( "86/136", input.copy( "UIIT_STT_NOT_EXIST_GUILD" ) );
	for ( const key of [ "86/178", "86/149" ] ) win.show( key, !!leader );
	if ( leader ) {
		win.setText( "86/158", leader.name );
		win.setText( "86/179", leader.master );
		win.setText( "86/151", allianceGuildCountText( rows.length ) );
		raceImage( view, "86/149", leader.model );
	}
	if ( selected ) {
		win.setText( "86/155", selected.name );
		win.setText( "86/148", selected.master );
		win.setText( "86/160", allianceMemberCountText( selected.flags, selected.level ) );
		raceImage( view, "86/162", selected.model );
	}
	for ( const [index, key] of UNION_ROWS.entries() ) unionRow( view, key, rows[index] );
	button( view, "86/56", "union-sort:name" );
	button( view, "86/60", "union-sort:level" );
	button( view, "86/51", "guild-union-invite", !armed.invite );
	button( view, "86/52", "guild-union-exit", !armed.exit );
	button( view, "86/53", "guild-union-expel", !armed.expel );
	scrollbar( view, "86/61", "union-scroll", rows.length, UNION_ROWS.length, 0 );
}

/*
================
hostileRow
================
*/
function hostileRow( view: RelationsView, key: string, entry: GuildWar | undefined ) {
	row( view, key, entry, "war-select:", !!entry && entry.id === view.input.warState.selected );
	if ( !entry ) return;
	view.window.setText( child( view, key, 127 ), entry.name );
	// The v1.150 hostile record has no level or crest.
	view.window.setText( child( view, key, 128 ), "" );
	view.window.hide( child( view, key, 131 ) );
}

/*
================
hostilePage
================
*/
function hostilePage( view: RelationsView ) {
	const input = view.input, win = view.window, rows = input.warRows, state = input.warState;
	const selected = rows.find( item => item.id === state.selected );
	const first = Math.min( Math.max( 0, state.offset ), Math.max( 0, rows.length - HOSTILE_VISIBLE ) );
	for ( const key of [ "2000/153", "2000/155", "2000/156", "2000/159", "2000/160", "2000/148", "2000/161" ] ) {
		win.show( key, !!selected );
	}
	win.show( "2000/135", !selected );
	win.setText( "2000/135", input.copy( "UIIT_STT_NOT_EXIST_GUILD" ) );
	if ( selected ) {
		win.setText( "2000/155", selected.name );
		win.setText( "2000/148", input.copy( "UIIT_CTL_GUILD_DONOTKNOW" ) );
		win.setText( "2000/160", input.copy( "UIIT_CTL_GUILD_DONOTKNOW" ) );
	}
	for ( const [index, key] of HOSTILE_ROWS.entries() ) hostileRow( view, key, rows[first + index] );
	for ( const key of [ "2000/269", "2000/270" ] ) win.hide( key );
	button( view, "2000/56", "war-sort:33" );
	button( view, "2000/60", "war-sort:34" );
	const master = guildSelf( input.social )?.grade === 0;
	button( view, "2000/52", "war-declare", !master );
	button( view, "2000/53", "war-surrender", !master || !selected || !!selected.ending );
	scrollbar( view, "2000/61", "war-scroll", rows.length, HOSTILE_VISIBLE, first );
}

/*
================
relationTabs

The union and hostility sub-tab art (gil_union_sub_tab, gil_hostility_sub_tab)
is an icon with no caption (org_ss/union_menu.png); the name is the tab's
hover tooltip, never text over the icon.
================
*/
function relationTabs( view: RelationsView ) {
	const labels = [ "UIIT_STT_GUILD_RESPECT_ALLY", "UIIT_STT_GUILD_RESPECT_WAR" ];
	for ( const [index, key] of [ "87", "88" ].entries() ) {
		const id = "war-relation:" + index, label = view.input.copy( labels[index]! );
		view.window.setChecked( key, view.input.warState.relation === index );
		view.window.setId( key, id );
		view.window.setLabel( key, label );
		view.window.setHelp( key, label );
	}
}

/*
================
relationPage
================
*/
function relationPage( view: RelationsView ) {
	const hostile = view.input.warState.relation === 1;
	view.window.show( "86", !hostile );
	view.window.show( "2000", hostile );
	relationTabs( view );
	if ( hostile ) hostilePage( view );
	else unionPage( view );
}

/*
================
warRow
================
*/
function warRow( view: RelationsView, key: string, entry: GuildWar | undefined ) {
	row( view, key, entry, "war-select:", !!entry && entry.id === view.input.warState.selected );
	if ( entry ) view.window.setText( child( view, key, 518 ), entry.name );
}

/*
================
contributionRow
================
*/
function contributionRow(
	view: RelationsView,
	key: string,
	entry: V1696GuildRelationsInput["warMembers"][number] | undefined
) {
	for ( const name of view.window.control( key )!.children ) view.window.show( name, !!entry );
	if ( !entry ) return;
	view.window.setText( child( view, key, 503 ), entry.name );
	view.window.setText( child( view, key, 504 ), String( entry.rank ) );
	view.window.setText( child( view, key, 505 ), String( entry.warScore ?? 0 ) );
}

/*
================
remainingTime
================
*/
function remainingTime( value: number, input: V1696GuildRelationsInput ): string {
	if ( value === WAR_UNLIMITED ) return input.copy( "UIIT_CTL_GUILDWAR_UNLIMITED" );
	const seconds = value | 0;
	return [
		Math.trunc( seconds / TIME_HOUR ),
		Math.trunc( (seconds % TIME_HOUR) / TIME_MINUTE ),
		seconds % TIME_MINUTE
	].map( n => String( n ).padStart( TIME_PAD, "0" ) ).join( " : " );
}

/*
================
warDetails
================
*/
function warDetails( view: RelationsView, selected: GuildWar | undefined ) {
	const win = view.window, input = view.input;
	for ( const key of [ "535", "536", "537", "538", "539", "540", "541", "542", "543", "544", "545", "546" ] ) {
		win.show( key, !!selected );
	}
	win.show( "62", !selected );
	win.setText( "62", input.copy( "UIIT_MSG_GUILDWAR_NOTENEMYGUILD" ) );
	if ( !selected ) return;
	const unlimited = input.copy( "UIIT_CTL_GUILDWAR_UNLIMITED" );
	const values = [
		selected.name,
		String( selected.localScore ),
		String( selected.enemyScore ),
		selected.type === 0 ? unlimited : String( warScoreLimits()[selected.type] ?? 0 ),
		selected.word38.toLocaleString( "en-US" ) + " " + input.copy( "UIIT_STT_GOLD" ),
		remainingTime( selected.word3c, input )
	];
	for ( const [index, key] of [ "541", "542", "543", "544", "545", "546" ].entries() ) {
		win.setText( key, values[index]! );
	}
}

/*
================
warTabHelp

A disabled control: hover reports it for its tooltip, a click does nothing.
================
*/
function warTabHelp( view: RelationsView, label: string ) {
	view.frame.controls.push( {
		id: "v1696-war-tab",
		label,
		rect: rect( view, "87" ),
		kind: "button",
		disabled: true,
		helpText: label
	} );
}

/*
================
warPage
================
*/
function warPage( view: RelationsView ) {
	const input = view.input, state = input.warState, rows = input.warRows, members = input.warMembers;
	// The war sub-tab (gil_war_sub_tab) is icon art too; it names itself on
	// hover. It is the page's only tab, so it carries no click.
	view.window.setChecked( "87", true );
	warTabHelp( view, input.copy( "UIIT_CTL_WARSIT_WARSITUATION" ) );
	const first = Math.min( Math.max( 0, state.offset ), Math.max( 0, rows.length - WAR_VISIBLE ) );
	const memberFirst = Math.min(
		Math.max( 0, state.contributionOffset ),
		Math.max( 0, members.length - CONTRIBUTION_VISIBLE )
	);
	for ( const [index, key] of WAR_ROWS.entries() ) warRow( view, key, rows[first + index] );
	for ( const [index, key] of CONTRIBUTION_ROWS.entries() ) {
		contributionRow( view, key, members[memberFirst + index] );
	}
	view.window.hide( "517" );
	warDetails( view, rows.find( row => row.id === state.selected ) );
	button( view, "245", "war-sort" );
	button( view, "248", "war-contribution-sort:60" );
	button( view, "247", "war-contribution-sort:61" );
	button( view, "63", "war-contribution-sort:62" );
	scrollbar( view, "246", "war-scroll", rows.length, WAR_VISIBLE, first );
	scrollbar( view, "256", "war-members", members.length, CONTRIBUTION_VISIBLE, memberFirst );
}

/*
================
drawV1696GuildRelations

The page origin retains the authored difference between its root and the
shell root. Deferred foreground controls and captions draw above the page.
================
*/
export function drawV1696GuildRelations(
	frame: UiFrame,
	window: ResLayoutWindow,
	shell: UiRect,
	shellRoot: UiRect,
	input: V1696GuildRelationsInput,
	tab: number
) {
	// Port-only, not native (v1.696 interface, #5118): relationship and war layouts.
	const root = window.layout.root.rect;
	const view: RelationsView = {
		frame,
		window,
		input,
		origin: [ shell[0] + root[0] - shellRoot[0], shell[1] + root[1] - shellRoot[1] ]
	};
	const quadStart = frame.quads.length, pathStart = frame.paths.length, controlStart = frame.controls.length;
	if ( tab !== WAR_TAB ) relationPage( view );
	else warPage( view );
	const quads = frame.quads.splice( quadStart ),
		paths = frame.paths.splice( pathStart ),
		controls = frame.controls.splice( controlStart );
	window.draw( frame, view.origin[0], view.origin[1] );
	frame.quads.push( ...quads );
	frame.paths.push( ...paths );
	frame.controls.push( ...controls );
}
