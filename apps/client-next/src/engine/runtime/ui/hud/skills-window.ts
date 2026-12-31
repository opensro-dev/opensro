/*
===========================================================================

skills-window.ts - draws the Skills page and the skill restoration window

Both show one mastery board (resinfo ifskillboard.txt): a tab per mastery
group, the masteries of the open tab, the picked mastery's head and four
rows of its skills. The main popup's page trains (ifskill.txt); the
restoration window (GDR_SKILLWITHDRAWAL) takes ranks back for a potion.
skill-slot.ts decides one cell, withdrawal.ts what may be taken back; ui.ts
keeps the picks and takes the clicks.

===========================================================================
*/
import { verticalScrollIds } from "@/engine/foundation/ui/vertical-scroll";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { UiControl, UiEvent, UiQuad, UiRect } from "@/engine/contracts/ui";
import { imageFace, nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import { type createSkillTrainingContext, masteryTrainingReason } from "@/engine/foundation/gameplay/skill-catalog";
import { type AuthoredLayout, authoredPaintOrder, authoredRect } from "@/engine/foundation/ui/authored-layout";
import { chatScrollbar } from "@/engine/foundation/ui/chat-scrollbar";
import { quickslotCooldownQuads, quickslotTimerPaths } from "@/engine/foundation/ui/quickslot-cooldown";
import type { SkillUi } from "@/engine/foundation/ui/skill-layout";
import type { AuthoredControlPaint, AuthoredWindowPaint, HudData, UiAuthoredFrame } from "../frame/frame-contract";
import { type SkillSlot, SkillSlot_Resolve } from "./skill-slot";
import type { createWithdrawalDialog } from "./withdrawal";

const SKILL_ART = "Media/interface/skill/";
const RECYCLE_ART = "Media/interface/recycle/";
const MASTERY_TAB_ART = SKILL_ART + "skl_mastery_tab.ddj";
const ROW_ART = nativeImage( SKILL_ART + "skl_mastery_bar.ddj" );
const LOCKED_ART = nativeImage( SKILL_ART + "skl_mastery_disable.ddj" );
const EMPTY_ART = nativeImage( SKILL_ART + "skl_mastery_nothing.ddj" );
const LEVEL_ART = nativeImage( SKILL_ART + "skl_level_tab.ddj" );
const MAX_ART = nativeImage( SKILL_ART + "skl_level_max.ddj" );
const LEARN_ART = nativeImage( SKILL_ART + "skl_button_add.ddj" );
const UPGRADE_ART = nativeImage( SKILL_ART + "skl_button_up.ddj" );
const TAKE_MASTERY_ART = nativeImage( RECYCLE_ART + "rec_setup_button.ddj" );
const TAKE_SKILL_ART = nativeImage( RECYCLE_ART + "rec_set_button.ddj" );

// 58DEE0 resizes control 5 (the outer skill frame), not control 10 (the board).
const SKILL_FRAME = 5;
const RESTORATION_FRAME_HEIGHT = 305;
// Between the potion's icon and the right edge its count keeps.
const POTION_NAME = [ 51, 315, 94, 13 ] as const;
const BOARD_LEFT = 6;
const BOARD_TOP = 29;
const TAB = [ 4, -23, 60, 24 ] as const;
const TAB_PITCH = 62;
const MASTERY = [ 12, 4, 68, 28 ] as const;
const MASTERY_ICON = [ 7, 7, 32, 32 ] as const;
// 6F3C30 positions rows using originY (0) and pitch (55). The 3 set by
// 5840C0/6F3700 reserves scrollbar space; it is not a row inset.
const ROW_PITCH = 55;
const ROW_SIZE = [ 328, 60 ] as const;
const GROUP_ICON = [ 7, 8, 20, 20 ] as const;
const COLUMNS = 8;
const COLUMN_PITCH = 36;
const SLOT = [ 37, 3, 32, 32 ] as const;
const SCROLL_ID = "skill-scroll";
const SCROLL = verticalScrollIds( SCROLL_ID );
const SCROLL_TRACK = [ 326, 19, 16, 177 ] as const;
const LEVEL_PLATE = [ 19, 17, 16, 16 ] as const;
const DIGIT_TOP = 24;
const DIGIT_SIZE = 8;
const DIGIT_PITCH = 5;
const ONE_DIGIT_LEFT = 26;
const TWO_DIGITS_LEFT = 24;

// The rows of the board on screen at once.
const SKILL_BOARD_ROWS = 4;

type Quote = ReturnType<ReturnType<typeof createWithdrawalDialog>["read"]>;
type Group = SkillUi["groups"][number];
type Mastery = SkillUi["masteries"][number];

/*
================
SkillsPaint

The authored page's drawing, plus tabs, tinted pictures and the skill
points' readout.
================
*/
export interface SkillsPaint extends AuthoredControlPaint {
	image( frame: UiAuthoredFrame, spec: { r: UiRect; path: string; color?: UiQuad["color"]; } ): void;
	rect( frame: UiAuthoredFrame, spec: { r: UiRect; color: UiQuad["color"]; textureId?: string; } ): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: { id: string; caption: string; r: UiRect; selected: boolean; style: { family: string; }; }
	): void;
	authoredSkillPoints(
		frame: UiAuthoredFrame,
		spec: Pick<Parameters<AuthoredWindowPaint["authoredText"]>[1], "node" | "ox" | "oy"> & { points: number; }
	): void;
}

/*
================
SkillsPick

The open tab, the picked mastery and the first row shown. scroll has a
fraction while its thumb is dragged.
================
*/
export interface SkillsPick {
	readonly tab: number;
	readonly mastery: number;
	readonly scroll: number;
}

/*
================
SkillsView

restoring draws the restoration window, with quote's removable ranks, in
place of the popup's page. popup opens the main popup and returns its pane. cap is the character's mastery total, time the world's clock
the cooldowns run on.
================
*/
interface SkillsView {
	readonly pick: SkillsPick;
	readonly selected: number;
	readonly game: GameplayState | null | undefined;
	readonly training: ReturnType<typeof createSkillTrainingContext>;
	readonly restoring: boolean;
	readonly quote: Quote | null;
	readonly cap: number;
	readonly time: number;
	readonly inspect: boolean;
	readonly iconPath: ( icon: string | undefined ) => string | null;
	readonly name: ( symbol: string | undefined, fallback: string ) => string;
	readonly popup: () => UiRect;
}

interface Page {
	readonly frame: UiAuthoredFrame;
	readonly draw: SkillsPaint;
	readonly hud: HudData;
	readonly view: SkillsView;
}

/*
================
placed

A picture's place inside its parent, moved by (dx, dy).
================
*/
function placed( [left, top, width, height]: readonly [number, number, number, number], x: number, y: number ): UiRect {
	return [ x + left, y + top, width, height ];
}

/*
================
masteriesOf
================
*/
function masteriesOf( view: SkillsView ) {
	return view.game?.progression?.masteries ?? [];
}

/*
================
offered

The masteries the character has, in the board's order.
================
*/
function offered( { hud, view }: Page ) {
	const own = masteriesOf( view );
	return hud.skillUi.masteries.filter( m => own.some( row => row.id === m.id ) );
}

/*
================
groupsOf
================
*/
function groupsOf( { hud }: Page, mastery: number ) {
	return hud.skillUi.groups.filter( g => g.mastery === mastery ).sort( ( a, b ) => a.row - b.row );
}

/*
================
scrollRange

The last possible first row, shared by drawing and thumb movement.
================
*/
function scrollRange( rows: number ): number {
	return Math.max( 0, rows - SKILL_BOARD_ROWS );
}

/*
================
settledPick

A pick the character no longer has falls back to the first one there is.
================
*/
function settledPick( page: Page ): SkillsPick {
	const { pick } = page.view, all = offered( page );
	const tab = all.some( m => m.tab === pick.tab ) ? pick.tab : all[0]?.tab ?? 0;
	const shown = all.filter( m => m.tab === tab );
	const mastery = shown.some( m => m.id === pick.mastery ) ? pick.mastery : shown[0]?.id ?? 0;
	const range = scrollRange( groupsOf( page, mastery ).length );
	return { tab, mastery, scroll: Math.min( pick.scroll, range ) };
}

/*
================
openRestoration

The restoration window's own frame. Returns its skill pane's origin.
================
*/
function openRestoration( { frame, draw, hud }: Page ): readonly [number, number] {
	const root = hud.root.GDR_SKILLWITHDRAWAL!, [, , width, height] = root.rect;
	const [px, py] = draw.windowOrigin( frame, {
		name: "withdrawal",
		initial: [ Math.max( 0, (frame.w - width) / 2 ), Math.max( 0, (frame.h - height) / 2 ), width, height ]
	} );
	draw.nativeFrame( frame, { node: root, px, py, caption: frame.copy( root.text ), closeId: "withdrawal-close" } );
	const [left, top] = hud.windows.ifskillwithdrawal!.GDR_SKILL!.rect;
	return [ px + left, py + top ];
}

/*
================
drawChrome

The page's frames and plates. Create and Withdrawal both call a different
control GDR_SKILL_BG. Native keeps both IDs (6 and 19); preserve the tab
backing too.
================
*/
function drawChrome( { frame, draw, hud, view }: Page, page: AuthoredLayout, ox: number, oy: number ) {
	if ( view.restoring ) draw.authoredChrome( frame, { node: hud.windows.ifskill!.GDR_SKILL_BG!, ox, oy } );
	for ( const node of authoredPaintOrder( page ) ) {
		if ( node.name === "GDR_SKILL_BOARD" || node.text ) continue;
		const [x, y, width] = node.rect, resized = view.restoring && node.id === SKILL_FRAME;
		const rect: UiRect = resized ? [ x, y, width, RESTORATION_FRAME_HEIGHT ] : node.rect;
		draw.authoredChrome( frame, { node: { ...node, rect }, ox, oy } );
	}
}

/*
================
drawTabs

A tab per mastery group, then the masteries of the open one.
================
*/
function drawTabs( page: Page, pick: SkillsPick, ox: number, oy: number ) {
	const { frame, draw, hud } = page, all = offered( page ), titles = hud.windows.ifskill_mastery!;
	for ( const [i, tab] of [ ...new Set( all.map( m => m.tab ) ) ].entries() ) {
		draw.nativeTab( frame, {
			id: "skill-tab:" + tab,
			caption: frame.copy( all.find( m => m.tab === tab )!.tabName ),
			r: placed( TAB, ox + TAB_PITCH * i, oy ),
			selected: tab === pick.tab,
			style: { family: "com_tab" }
		} );
	}
	for ( const [i, m] of all.filter( row => row.tab === pick.tab ).entries() ) {
		const r = placed( MASTERY, ox + MASTERY[2] * i, oy ), selected = m.id === pick.mastery;
		const label = frame.copy( m.name );
		draw.image( frame, { r, path: nativeImageState( MASTERY_TAB_ART, selected ? "_on" : "_off" ) } );
		draw.authoredText( frame, { node: titles.GDR_STM_STATIC_TITLE!, ox: r[0], oy: r[1], value: label } );
		frame.controls.push( { id: "skill-mastery:" + m.id, label, rect: r, kind: "button", selected } );
	}
}

/*
================
drawMasteryButton

Take a level of the mastery back, or train the next one.
================
*/
function drawMasteryButton( { frame, draw, hud, view }: Page, id: number, ox: number, oy: number ) {
	const { restoring, quote, game } = view, node = hud.windows.ifskillboard!.GDR_SKILLBOARD_BTNLEVUP!;
	const pending = !!game?.trainingPending;
	if ( restoring ) {
		const row = quote?.rows.find( r => r.kind === "mastery-withdraw" && r.id === id );
		if ( !row || row.blocked ) return;
		draw.authoredButton( frame, {
			node: { ...node, texture: TAKE_MASTERY_ART },
			ox,
			oy,
			id: "withdrawal-choice:mastery-withdraw:" + id,
			label: frame.copy( "UIIT_STT_CIRCULATION_WITHDRAW_MASTERY_WND" ),
			disabled: !quote?.quantity || pending
		} );
		return;
	}
	if ( !game?.progression || masteryTrainingReason( id, game.progression, hud.masteryCosts ) ) return;
	draw.authoredButton( frame, {
		node,
		ox,
		oy,
		id: "mastery:" + id,
		label: frame.copy( "PARAM_MASTERY_LEVEL_TOTAL" ),
		disabled: pending
	} );
}

/*
================
drawMastery

The picked mastery's name, level and icon above its skills.
================
*/
function drawMastery( page: Page, mastery: Mastery | undefined, ox: number, oy: number ) {
	const { frame, draw, hud, view } = page, board = hud.windows.ifskillboard!, at = { ox, oy };
	draw.authoredImage( frame, { ...at, node: board.GDR_SKILLBOARD_MASTERYBOARD! } );
	if ( !mastery ) return;
	const level = masteriesOf( view ).find( m => m.id === mastery.id )?.level ?? 0;
	const label = frame.copy( mastery.name ), icon = view.iconPath( mastery.icon );
	const title = label + " " + frame.copy( "PARAM_MASTERY" );
	draw.authoredText( frame, { ...at, node: board.GDR_SKILLBOARD_MASTERYNAME!, value: title } );
	draw.authoredText( frame, { ...at, node: board.GDR_SKILLBOARD_MASTERYLEV!, value: "Lv " + level } );
	if ( icon ) {
		const r = placed( MASTERY_ICON, ox, oy );
		draw.image( frame, { r, path: icon } );
		frame.controls.push( { id: "mastery-info:" + mastery.id, label, rect: r, kind: "region" } );
	}
	drawMasteryButton( page, mastery.id, ox, oy );
}

/*
================
drawSlotButton

What a click on the cell's corner does: take a rank back, learn the next
one, or nothing, at the highest rank.
================
*/
function drawSlotButton( { frame, draw, hud, view }: Page, { owned, button }: SkillSlot, ox: number, oy: number ) {
	const { restoring, quote, game } = view, node = hud.windows.ifskill_slot!.GDR_STMS_BTN_LEVELUP!;
	if ( restoring ) {
		const row = quote?.rows.find( r => r.kind === "skill-withdraw" && r.id === owned?.id );
		if ( !row || row.blocked ) return;
		draw.authoredButton( frame, {
			node: { ...node, texture: TAKE_SKILL_ART },
			ox,
			oy,
			id: "withdrawal-choice:skill-withdraw:" + row.id,
			label: frame.copy( "UIIT_STT_CIRCULATION_WITHDRAW_SKILL" ),
			disabled: !quote?.quantity || !!game?.trainingPending
		} );
		return;
	}
	if ( button.kind === "max" ) draw.authoredImage( frame, { node: { ...node, texture: MAX_ART }, ox, oy } );
	if ( button.kind !== "learn" ) return;
	draw.authoredButton( frame, {
		node: { ...node, texture: button.upgrade ? UPGRADE_ART : LEARN_ART },
		ox,
		oy,
		id: "skill-learn:" + button.skill.id,
		label: view.name( button.skill.nameSymbol, button.skill.name )
	} );
}

/*
================
drawLearned

A learned skill's running cooldown and its rank. A cast shares its cooldown
group with every rank of the chain, so the used skill's lower ranks sweep
with it, as the quickslot's do.
================
*/
function drawLearned( { frame, draw, view }: Page, { id, level }: NonNullable<SkillSlot["owned"]>, r: UiRect ) {
	const defined = view.training.skill( id ), digits = String( level );
	if ( defined ) {
		const sweep = quickslotCooldownQuads( view.game?.skillCooldowns ?? [], defined, view.time, r, frame.full );
		frame.paths.push( ...quickslotTimerPaths() );
		frame.quads.push( ...sweep.filter( q => frame.resources.has( q.texture ) ) );
	}
	draw.image( frame, { r: placed( LEVEL_PLATE, r[0], r[1] ), path: LEVEL_ART } );
	const left = r[0] + (digits.length === 1 ? ONE_DIGIT_LEFT : TWO_DIGITS_LEFT);
	for ( const [n, digit] of [ ...digits ].entries() ) {
		draw.image( frame, {
			r: [ left + n * DIGIT_PITCH, r[1] + DIGIT_TOP, DIGIT_SIZE, DIGIT_SIZE ],
			path: nativeImage( SKILL_ART + "skl_lv_number_" + digit + ".ddj" )
		} );
	}
}

/*
================
slotArt
================
*/
function slotArt( { icon }: SkillSlot, view: SkillsView ) {
	if ( icon.kind === "skill" ) return view.iconPath( icon.icon );
	return icon.kind === "mastery-disable" ? LOCKED_ART : EMPTY_ART;
}

/*
================
drawSlot

One cell of the board. 589050 disables the drag source for passive skills
(info+61 == 0).
================
*/
function drawSlot( page: Page, slot: SkillSlot, r: UiRect ) {
	const { frame, draw, hud, view } = page, { entry, owned, alpha } = slot, art = slotArt( slot, view );
	if ( art ) draw.image( frame, { r, path: art, color: alpha < 1 ? [ 1, 1, 1, alpha ] : frame.white } );
	if ( !entry ) return;
	drawSlotButton( page, slot, r[0], r[1] );
	const usable = !!owned && (hud.tooltipSkills.get( entry.id )?.basicActivity ?? 0) !== 0;
	frame.controls.push( {
		id: "skill:" + entry.id,
		label: view.name( entry.name, "" ),
		rect: r,
		kind: "button",
		rightActivate: usable && !view.restoring,
		draggable: usable,
		selected: entry.id === view.selected,
		inspect: view.inspect
	} );
	if ( owned ) drawLearned( page, owned, r );
}

/*
================
drawGroup

One row: the group's icon and its eight cells.
================
*/
function drawGroup( page: Page, group: Group, x: number, y: number ) {
	const { frame, draw, hud, view } = page, icon = view.iconPath( group.icon );
	const id = "skill-group:" + group.mastery + ":" + group.row, label = frame.copy( group.name );
	draw.image( frame, { r: [ x, y, ...ROW_SIZE ], path: ROW_ART } );
	if ( icon ) {
		const focus = imageFace( icon, "_focus" ), r = placed( GROUP_ICON, x, y ), { has } = frame.resources;
		const textureId = frame.hover === id && has( focus ) ? focus : icon;
		frame.paths.push( icon, focus );
		if ( has( icon ) ) draw.rect( frame, { r, color: frame.white, textureId } );
		frame.controls.push( { id, label, helpText: label, rect: r, kind: "region" } );
	}
	for ( let column = 0; column < COLUMNS; column++ ) {
		const slot = SkillSlot_Resolve( {
			candidates: hud.skillUi.slots[group.mastery + ":" + group.row + ":" + column] ?? [],
			training: view.training,
			masteries: masteriesOf( view ),
			progression: view.game?.progression
		} );
		drawSlot( page, slot, placed( SLOT, x + COLUMN_PITCH * column, y ) );
	}
}

/*
================
scrollSkillsWindow

Both windows draw the same controls. Accept a drag only for the visible
thumb. Wheel input stays inside the board under the pointer.
================
*/
export function scrollSkillsWindow(
	event: UiEvent,
	controls: readonly UiControl[],
	catalog: SkillUi | undefined,
	mastery: number,
	scroll: number
): number | null {
	if ( event.kind !== "scroll" && event.kind !== "drag" ) return null;
	if ( event.kind === "drag" && event.id !== SCROLL.thumb ) return null;
	const up = controls.find( c => c.id === SCROLL.up )?.rect;
	const down = controls.find( c => c.id === SCROLL.down )?.rect;
	if ( !up || !down || !catalog ) return null;
	if ( event.kind === "scroll" ) {
		const left = up[0] - SCROLL_TRACK[0] - up[2];
		if ( event.x < left || event.x >= up[0] + up[2] || event.y < up[1] || event.y >= down[1] + down[3] ) {
			return null;
		}
		return Math.max( 0, scroll + Math.sign( event.delta ) );
	}
	const rows = catalog.groups.filter( group => group.mastery === mastery ).length;
	const range = scrollRange( rows );
	return Math.max( 0, Math.min( range, scroll + event.dy * range / SCROLL_TRACK[3] ) );
}

/*
================
drawBoard
================
*/
function drawBoard( page: Page, { mastery, scroll }: SkillsPick, ox: number, oy: number ) {
	const { frame, hud } = page, groups = groupsOf( page, mastery ), first = Math.floor( scroll );
	const [x, y] = authoredRect( hud.windows.ifskillboard!.GDR_SKILLBOARD_BOARD!, ox, oy );
	for ( const [i, group] of groups.slice( first, first + SKILL_BOARD_ROWS ).entries() ) {
		drawGroup( page, group, x, y + i * ROW_PITCH );
	}
	const bar = chatScrollbar(
		SCROLL_ID,
		placed( SCROLL_TRACK, x, y ),
		groups.length,
		SKILL_BOARD_ROWS,
		scrollRange( groups.length ) - scroll,
		frame.resources.size,
		frame.full,
		frame.hover,
		frame.pressed
	);
	frame.paths.push( ...bar.paths );
	frame.quads.push( ...bar.quads );
	frame.controls.push( ...bar.controls );
}

/*
================
drawPotion

The potion a restoration spends, and how many are left. Port-only: the name's
box is widened to its icon and the name wraps there; on one line "Skill
Restoration Potion" ran over the icon.
================
*/
function drawPotion( { frame, draw, view }: Page, page: AuthoredLayout, quote: Quote, ox: number, oy: number ) {
	const { potion, quantity } = quote, icon = view.iconPath( potion?.icon ), at = { ox, oy };
	if ( icon ) draw.image( frame, { r: authoredRect( page.GDR_SKILL_ICON_QSP_ALL_POTION!, ox, oy ), path: icon } );
	const count = `${quantity} ${frame.copy( "UIIT_STT_UNIT" )}`;
	const authored = page.GDR_SKILL_TEXT_QSP_ITEM_NAME!, node = { ...authored, rect: POTION_NAME };
	draw.authoredText( frame, { ...at, node, value: potion?.name ?? "", label: true } );
	draw.authoredText( frame, { ...at, node: page.GDR_SKILL_TEXT_QSP_ITEM_NUM!, value: count } );
}

/*
================
drawTexts

The page's captions, the skill points and the mastery total.
================
*/
function drawTexts( page: Page, layout: AuthoredLayout, ox: number, oy: number ) {
	const { frame, draw, view } = page;
	for ( const node of Object.values( layout ) ) {
		if ( node.text ) draw.authoredText( frame, { node, ox, oy, value: frame.copy( node.text ) } );
	}
	if ( view.quote ) drawPotion( page, layout, view.quote, ox, oy );
	const points = view.game?.progression?.skillPoints ?? 0;
	const total = masteriesOf( view ).reduce( ( n, m ) => n + m.level, 0 );
	draw.authoredSkillPoints( frame, { node: layout.GDR_SKILL_TEXT_SP_NUM!, ox, oy, points } );
	draw.authoredText( frame, {
		node: layout.GDR_SKILL_TEXT_TOTAL_MASTERYLEV_NUM!,
		ox,
		oy,
		value: total + "/" + view.cap
	} );
}

/*
================
drawSkillsWindow

Returns the picks as drawn, for ui.ts to keep. Restoration coexists with
inventory; its cold-resource cache must never replay the primary popup's
controls into this second window.
================
*/
export function drawSkillsWindow( frame: UiAuthoredFrame, draw: SkillsPaint, view: SkillsView ): SkillsPick {
	const hud = frame.hud!, page: Page = { frame, draw, hud, view }, pick = settledPick( page );
	const layout = view.restoring ? hud.withdrawalPage : hud.windows.ifskill!;
	const mark = draw.beginWindow( frame ), [ox, oy] = view.restoring ? openRestoration( page ) : view.popup();
	const left = ox + BOARD_LEFT, top = oy + BOARD_TOP;

	drawChrome( page, layout, ox, oy );
	drawTabs( page, pick, ox, oy );
	draw.authoredChrome( frame, { node: { ...layout.GDR_SKILL_BOARD!, type: "CIFFrame" }, ox, oy } );
	drawMastery( page, offered( page ).find( m => m.id === pick.mastery ), left, top );
	drawBoard( page, pick, left, top );
	drawTexts( page, layout, ox, oy );
	draw.endWindow( frame, mark, view.restoring ? "withdrawal" : "primary" );
	return pick;
}
