/*
===========================================================================

nameplates.ts - the name board under a character's overhead lines

One line: the beginner mark, the titles, the name and the job mark, on a dark
plate. A dropped item shows its name the same way, and a companion its
owner's under its own. name-visibility.ts decides whether a name shows.

===========================================================================
*/
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { nameColorRgba } from "@/engine/foundation/gameplay/name-color";
import { sunDropChatColor } from "@/engine/foundation/ui/chat-layout";
import { groundItemName, groundItemNameVisible } from "@/engine/foundation/ui/ground-item-label";
import { monsterEmblemPath, monsterNameplateMark, monsterShownName } from "@/engine/foundation/ui/monster-nameplate";
import {
	beginnerMarkShown,
	boardText,
	hiddenSilkCos,
	jobMark,
	overheadBoardVisible
} from "@/engine/foundation/ui/name-visibility";
import {
	boardDisplayName,
	companionOwnerNameplate,
	duelNameSpans,
	nameLineSpans,
	nameLineTitleFormat,
	nameMarkQuad,
	type OverheadLayout,
	TITLE_NAME_COLOR,
	TITLE_NAME_GAP,
	titledNameRow
} from "@/engine/foundation/ui/overhead-layout";
import { isStaffNameplate, staffNameplateAura, staffNameplateSparks } from "@/engine/foundation/ui/staff-nameplate";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { battleArenaGauge } from "./battle-arena-view";
import {
	blinded,
	overheadBox,
	overheadIcon,
	overheadPlate,
	type OverheadView,
	overheadWords,
	pictureReady,
	seenThrough
} from "./overhead-parts";

const NAMED_KINDS: readonly string[] = [ "local-player", "player", "monster", "npc", "cos" ];
const BEGINNER_MARK = nativeImage( "Media/icon/etc/icon_rudiment.ddj" );
const BEGINNER_MARK_LEFT = 21.5;
const MARK_SIZE = 16;
// Both marks stand this far above the name's line.
const MARK_RISE = 1.5;
// 86B350 draws the job mark 4 px right of the name board, which reaches
// 1.5 px past the text, level with the beginner mark on its left.
const JOB_MARK_GAP = 5.5;
const BOLD = 2;
const DROP_TINT = 1;
const DROP_TINT_COLOR = [ 114 / 255, 191 / 255, 1, 1 ] as const;
const PLAIN_WHITE = [ 1, 1, 1, 1 ] as const;
const DEFAULT_NAME_COLOR = 0xffffffff;
// 86AB90: the dress bar under the head, 4.8 px a second, shrinking 0.48 px
// every 100 ms, in ARGB FFFFEE1F.
const DRESS_BAR_LEFT = -24;
const DRESS_BAR_TOP = 10;
const DRESS_BAR_HEIGHT = 2;
const DRESS_BAR_PER_SECOND = 4.8;
const DRESS_BAR_PER_TENTH = 0.48;
const DRESS_BAR_COLOR = [ 1, 0xee / 255, 0x1f / 255, 1 ] as const;
const TENTH_MS = 100;
const SECOND_MS = 1000;

/*
================
BoardContext

What the board decision needs besides the view: who shows a line above the
name, which mounts carry a rider, and where a rider's board stands.
================
*/
export interface BoardContext {
	readonly overlaid: ReadonlySet<number>;
	readonly ridden: ReadonlySet<number>;
	boardAt( entity: EntityState ): EntityState;
}

/*
================
Board

One character's name line, measured. left is where the name starts; width is
the name's with its duel emblem, and lead the titles' before it.
================
*/
interface Board {
	readonly entity: EntityState;
	readonly lines: OverheadLayout | undefined;
	readonly name: string;
	readonly format: string | undefined;
	readonly fontStyle: number;
	readonly lead: number;
	readonly width: number;
	readonly top: number;
	readonly height: number;
	readonly left: number;
	readonly rowLeft: number;
	readonly line: UiRect;
	readonly plate: UiRect;
}

/*
================
drawNameplates

Returns whether a dress bar is running, which needs the next frame too.
================
*/
export function drawNameplates( frame: UiAuthoredFrame, view: OverheadView, context: BoardContext ): boolean {
	let running = false;
	for ( const entity of view.entities ) running = drawNameplate( frame, view, context, entity ) || running;
	return running;
}

/*
================
drawNameplate
================
*/
function drawNameplate(
	frame: UiAuthoredFrame,
	view: OverheadView,
	context: BoardContext,
	entity: EntityState
): boolean {
	if ( entity.groundItem ) {
		drawDropName( frame, view, entity, entity.groundItem );
		return false;
	}
	if ( !NAMED_KINDS.includes( entity.kind ) || blinded( entity, view ) ) return false;
	const running = drawDressBar( frame, view, entity );
	if ( boardShown( view, context, entity ) ) drawBoard( frame, view, entity );
	return running;
}

/*
================
drawDropName

86E8FD -> 7827A0 sets backing ARGB 40000000 after construction. 7832C0 draws
a one-pixel margin; 86E8EB sets tint 1. Port-only (#1640): an admitted Seal
of Sun drop's plate is gold (the Sun notice colour), over the native tint.
================
*/
function drawDropName(
	frame: UiAuthoredFrame,
	view: OverheadView,
	entity: EntityState,
	drop: NonNullable<EntityState["groundItem"]>
) {
	const { game, local, dropNames } = view, hovered = entity.gid === view.hoveredGid;
	if ( !groundItemNameVisible( entity, game?.pose ?? local, hovered, dropNames ) ) return;
	const value = groundItemName( entity, frame.copy( "UIIT_STT_GOLD" ) ), from = frame.quads.length;
	const width = frame.text.run( value ).width, height = frame.text.boardHeight();
	const rect: UiRect = [ -(width >> 1), -(height >> 1), width, height ];
	if ( value && height ) overheadPlate( frame, entity.gid, rect );
	overheadWords( frame, entity.gid, { value, rect, color: dropColor( frame, view, entity, drop ) } );
	seenThrough( frame, from );
}

/*
================
dropColor
================
*/
function dropColor(
	frame: UiAuthoredFrame,
	view: OverheadView,
	entity: EntityState,
	{ sunMarker, tint }: NonNullable<EntityState["groundItem"]>
): UiQuad["color"] {
	if ( sunMarker ) return sunDropChatColor();
	const petGear = view.petGearPlate( entity.refObjId, tint, !!view.game?.attackPetExpansion );
	return petGear ?? (tint === DROP_TINT ? DROP_TINT_COLOR : frame.white);
}

/*
================
drawDressBar

It shows whether or not the name does. Port-only (#3910): an arena flag take
arms the same gauge.
================
*/
function drawDressBar( frame: UiAuthoredFrame, view: OverheadView, entity: EntityState ): boolean {
	const { game, now } = view, own = entity.gid === game?.localGid;
	const progress = battleArenaGauge( entity.actionProgress, game?.battleArena, own );
	if ( !progress || now - progress.startedAtMs >= progress.seconds * SECOND_MS ) return false;
	const tenths = Math.floor( Math.max( 0, now - progress.startedAtMs ) / TENTH_MS );
	const width = progress.seconds * DRESS_BAR_PER_SECOND - tenths * DRESS_BAR_PER_TENTH, from = frame.quads.length;
	overheadBox( frame, entity.gid, [ DRESS_BAR_LEFT, DRESS_BAR_TOP, width, DRESS_BAR_HEIGHT ], DRESS_BAR_COLOR );
	seenThrough( frame, from );
	return true;
}

/*
================
boardShown

One decision for the name and every overhead icon: an icon never shows
without its name (name-visibility.ts header). 85F5DC skips the name board
and the icon pass while the /id byte (0xCCB5D8) is clear; the dress bar is
CICUser_Draw's (86AB90) and stays.
================
*/
function boardShown( view: OverheadView, context: BoardContext, entity: EntityState ): boolean {
	const { options, local, game } = view, { gid } = entity;
	if ( !view.showIds || entity.debugHidden || hiddenSilkCos( entity, options.hideSilkCos ) ) return false;
	return overheadBoardVisible(
		context.boardAt( entity ),
		local,
		gid === view.hoveredGid,
		options,
		game?.pose,
		context.overlaid.has( gid ),
		context.ridden.has( gid )
	);
}

/*
================
drawBoard
================
*/
function drawBoard( frame: UiAuthoredFrame, view: OverheadView, entity: EntityState ) {
	const fontStyle = entity.gid === view.game?.target ? BOLD : 0;
	// Port-only, custom: a name emblem replaces the full name only once drawn.
	const emblem = monsterEmblemPath( entity ),
		shownName = monsterShownName( entity, !!emblem && frame.resources.has( emblem ) );
	drawPartyMark( frame, entity, frame.text.run( shownName ?? "", fontStyle ).width );
	const board = measuredBoard( frame, view, entity, { shownName, fontStyle } );
	const { gid } = entity, { name, plate, height } = board, staff = staffBoard( view, board );
	drawBeginnerMark( frame, view, board );
	if ( staff ) frame.quads.push( staffNameplateAura( plate, frame.full, gid ) );
	if ( name && height ) overheadPlate( frame, gid, board.line );
	drawJobMark( frame, view, board );
	drawTitles( frame, board );
	const color = nameColorRgba( entity.nameColor ?? DEFAULT_NAME_COLOR );
	drawName( frame, board, color );
	if ( staff ) frame.quads.push( ...staffNameplateSparks( plate, frame.full, gid ) );
	drawOwner( frame, view, entity );
	if ( gid === view.hoveredGid && board.width ) {
		overheadBox( frame, gid, [ board.left, board.top + height - 1, board.width, 1 ], color );
	}
}

/*
================
drawPartyMark
================
*/
function drawPartyMark( frame: UiAuthoredFrame, entity: EntityState, nameWidth: number ) {
	const mark = monsterNameplateMark( entity, [ nameWidth, frame.text.boardHeight() ] );
	if ( mark ) overheadIcon( frame, entity.gid, mark.path, mark.rect );
}

/*
================
measuredBoard

Port-only (#3530): the tier's coloured title rides the same board, ahead of
the name, and the Hwan title (native in the later client, #3919) closest to
it. Every title's width is in the one lead, so the centred board stands
behind the whole line and no two titles share a slot. A title on the name
line itself (worn, or a rostered player's Contributor title) prints through
the name's format, never as a segment here.
================
*/
function measuredBoard(
	frame: UiAuthoredFrame,
	view: OverheadView,
	entity: EntityState,
	{ shownName, fontStyle }: { readonly shownName: string | undefined; readonly fontStyle: number; }
): Board {
	const { game, options } = view, lines = view.overheads.get( entity.gid );
	const own = entity.gid === game?.localGid ? view.characterName : "";
	const format = nameLineTitleFormat( entity, game?.contributorTitles, game?.localGid, options );
	const plain = boardText( entity, entity.boardName ?? shownName ?? own ?? "" );
	const name = boardDisplayName( entity, plain, format, game?.staffRoster );
	const lead = titleAdvance( frame, lines?.tierText ) + titleAdvance( frame, lines?.hwanText );
	const width = frame.text.run( name, fontStyle ).width + emblemAdvance( lines );
	const height = frame.text.boardHeight(), top = -(height >> 1);
	const titles = Math.max( 0, lead - TITLE_NAME_GAP ), row = titledNameRow( name ? titles : 0, width );
	return {
		entity,
		lines,
		name,
		format,
		fontStyle,
		lead: titles,
		width,
		top,
		height,
		left: row.nameLeft,
		rowLeft: row.left,
		line: [ row.left, top, row.total, height ],
		plate: [ row.left - 1, top - 1, row.total + 2, height + 2 ]
	};
}

/*
================
titleAdvance

A title's width and the gap after it.
================
*/
function titleAdvance( frame: UiAuthoredFrame, title: string | undefined ): number {
	const width = title ? frame.text.run( title, BOLD ).width : 0;
	return width > 0 ? width + TITLE_NAME_GAP : 0;
}

/*
================
emblemAdvance
================
*/
function emblemAdvance( lines: OverheadLayout | undefined ): number {
	return lines?.duelMark ? lines.duelMark.size + TITLE_NAME_GAP : 0;
}

/*
================
drawBeginnerMark
================
*/
function drawBeginnerMark( frame: UiAuthoredFrame, view: OverheadView, { entity, lead, width, height, top }: Board ) {
	if ( !beginnerMarkShown( entity, view.options ) || !pictureReady( frame, BEGINNER_MARK ) || !height ) return;
	const left = titledNameRow( lead, width ).left - BEGINNER_MARK_LEFT;
	frame.quads.push( nameMarkQuad( entity.gid, BEGINNER_MARK, frame.full, left, MARK_SIZE, top - MARK_RISE ) );
}

/*
================
staffBoard

Port-only, not native (owner 2026-11-28): a staff member's board wears the
animated layers (staff-nameplate.ts).
================
*/
function staffBoard( view: OverheadView, { entity, name, height }: Board ): boolean {
	if ( !view.staffFx || !name || !height ) return false;
	const { kind, boardName } = entity, own = entity.gid === view.game?.localGid ? view.characterName : undefined;
	return isStaffNameplate( { kind, name: entity.name || own, boardName }, view.game?.staffRoster );
}

/*
================
drawJobMark
================
*/
function drawJobMark( frame: UiAuthoredFrame, view: OverheadView, { entity, left, width, top, height }: Board ) {
	const job = jobMark( entity, view.options );
	if ( !job || !height ) return;
	const rect: UiRect = [ left + width + JOB_MARK_GAP, top - MARK_RISE, MARK_SIZE, MARK_SIZE ];
	overheadIcon( frame, entity.gid, nativeImage( "Media/interface/ifcommon/" + job + ".ddj" ), rect );
}

/*
================
drawTitles

The tier's title, then the Hwan title before the name, each bold in its own
colour.
================
*/
function drawTitles( frame: UiAuthoredFrame, { entity, lines, name, rowLeft, top, height }: Board ) {
	if ( !lines || !name || !height ) return;
	const { tierText, tierColor = PLAIN_WHITE, hwanText, hwanColor = PLAIN_WHITE } = lines;
	const hwanLeft = rowLeft + titleAdvance( frame, tierText );
	drawTitle( frame, entity.gid, { value: tierText, left: rowLeft, top, height, color: tierColor } );
	drawTitle( frame, entity.gid, { value: hwanText, left: hwanLeft, top, height, color: hwanColor } );
}

/*
================
drawTitle
================
*/
function drawTitle(
	frame: UiAuthoredFrame,
	gid: number,
	title: {
		readonly value: string;
		readonly left: number;
		readonly top: number;
		readonly height: number;
		readonly color: UiQuad["color"];
	}
) {
	const { value, left, top, height, color } = title;
	if ( !value ) return;
	const rect: UiRect = [ left, top, frame.text.run( value, BOLD ).width, height ];
	overheadWords( frame, gid, { value, rect, color, fontStyle: BOLD } );
}

/*
================
drawName

CICUser 858810 gives the actual [GM] name prefix priority over player
relation colors. This is presentation, never a privilege check. Port-only
(#3358): every title keeps its yellow on the name line (overhead-layout.ts
nameLineSpans), and a ranked duel's emblem stands before the name.
================
*/
function drawName( frame: UiAuthoredFrame, board: Board, nameColor: UiQuad["color"] ) {
	const { entity, lines, name, format, fontStyle, top, height } = board, mark = lines?.duelMark;
	let left = board.left;
	for ( const span of mark ? duelNameSpans( name, format ) : nameLineSpans( name, format ) ) {
		if ( mark && !span.title ) {
			drawDuelMark( frame, entity.gid, mark, left );
			left += emblemAdvance( lines );
		}
		const width = frame.text.run( span.text, fontStyle ).width, color = span.title ? TITLE_NAME_COLOR : nameColor;
		overheadWords( frame, entity.gid, { value: span.text, rect: [ left, top, width, height ], color, fontStyle } );
		left += width;
	}
}

/*
================
drawDuelMark
================
*/
function drawDuelMark(
	frame: UiAuthoredFrame,
	gid: number,
	mark: NonNullable<OverheadLayout["duelMark"]>,
	left: number
) {
	if ( pictureReady( frame, mark.path ) ) {
		frame.quads.push( nameMarkQuad( gid, mark.path, frame.full, left, mark.size ) );
	}
}

/*
================
drawOwner

A companion's owner under its name. Only a companion's plate reads its owner:
a scan of every row per player board was the HUD's largest cost.

854BB8: with no guild record the soldier's row keeps the owner's name colour,
so the label colour is passed only when the owner actually has a guild
(another player by its guild name, the local player through social.guild);
overheadLayout's row colour alone is unconditional and would hand a guildless
owner the default blue.
================
*/
function drawOwner( frame: UiAuthoredFrame, view: OverheadView, entity: EntityState ) {
	const height = frame.text.boardHeight();
	if ( entity.kind !== "cos" || !height ) return;
	const { game } = view, owner = view.entities.find( row => row.gid === entity.ownerGid );
	const guild = owner?.gid === game?.localGid ? game?.social?.guild?.name : owner?.guildName;
	const guildColor = guild && owner ? view.overheads.get( owner.gid )?.guildColor : undefined;
	const plate = companionOwnerNameplate( entity, owner, view.options, guildColor );
	if ( !plate ) return;
	const width = frame.text.run( plate.text ).width;
	const rect: UiRect = [ -(width >> 1), plate.y - (height >> 1), width, height ];
	overheadPlate( frame, entity.gid, rect );
	overheadWords( frame, entity.gid, { value: plate.text, rect, color: plate.color } );
}
