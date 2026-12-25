/*
===========================================================================

overhead-layout.ts - the rows stacked over a character's name

The guild or companion-owner row, the vitals (quick status), the fortress mark and
crest, a stall's title, and (port-only, #2958) a 5-star caravan's star
row over its transport; speech rises above the highest row.
withoutBoardPass is the same stack with the /id byte clear: only the stall
title and speech board remain. A Contributor's title (port-only, #3358)
is no board segment of its own: it prints on the name line through its
title format, like a worn title (#3502 slice E, nameLineTitleFormat).
The Hwan title (native in the later
client, #3919) rides the same board, closest to the name: the word of
the character's Hwan level for its race, from the level table the later
client loads (hwanleveldata.txt, textdata type 0x44 in its loader at
0x87cec0), resolved through the system-text catalog.

===========================================================================
*/
import { iconPath } from "./icon";
import { flagWarDoor } from "@/engine/foundation/gameplay/flagwar";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import type { DecorRoster, DecorWords } from "@/engine/contracts/decor";
import { decorOf } from "@/engine/foundation/decor/decor-of";
import type { EntityState } from "@/engine/contracts/world";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { GameOptions } from "@/engine/foundation/gameplay/game-options";
import type { UiQuad } from "@/engine/contracts/ui";
import { quickStatus } from "./quick-status";
import { fortressActive, fortressStatus } from "@/engine/foundation/gameplay/fortress";
import { STALL_TITLE_MODE } from "@/engine/foundation/gameplay/interaction-approach";
import { NAME_COLOR_WHITE, nameColorRgba } from "@/engine/foundation/gameplay/name-color";
import { TRADE_STARS_MAX, tradeStarTint } from "@/engine/foundation/gameplay/cos-trade-info";
import { NO_JOB_CLASS } from "@/engine/foundation/gameplay/job-guild";
import { hwanTitleKey } from "@/engine/foundation/gameplay/hwan-skin";
import { staffBoardName, type StaffRosterEntry } from "@/engine/foundation/gameplay/staff-roster";
import { tierName } from "./job-honor";

// CICCos 855CBC subtracts the double 20.0 at C46198 before drawing the owner.
const COMPANION_OWNER_Y = -20;
// 854B95..854C02's tid-word gates: low byte 0xC6 and band 5 (server's
// MercenaryBand): every guild soldier reference carries this one word.
const GUILD_SOLDIER_TID_WORD = 0x29c6;
// The stall title (the +0x464 board) rides this far above the highest row.
const STALL_TITLE_RISE = 20;
// Port-only (#2958): a 5-star caravan's star row over its transport. The
// art and the 5-star tint are the transport bag's own (6A7DD0,
// cos-trade-info.ts); the row rides this far above the highest row.
const CARAVAN_STAR_PATH = "Media/interface/ifcommon/com_star.ddj";
const CARAVAN_STAR_RISE = 20;
// Port-only, not native (#3358): a rostered player's Contributor title
// as a title format, the shape every title row takes ("Big Spender %s").
// Worn titles print bare (owner 2026-12-17), but the Contributor title
// keeps the square brackets its chat tag has always worn ("[Contributor]",
// chat-layout.ts CONTRIBUTOR_TAG; owner 2026-12-17). The name line prints
// the name through it, so the title sits on the name line like a worn
// title (#3502 slice E). The roster is the server's
// word (contributor-titles.ts); with SRO_CONTRIBUTOR_TITLES off no frame
// arrives and no title ever shows.
export const CONTRIBUTOR_TITLE_FORMAT = "[Contributor] %s";
// A title's own colour on the name line, every title alike: pure yellow
// as the owner asked (#3358, 2026-11-14; 2026-12-17 for the worn
// titles), not the name's colour; #5791 lost it when the title moved
// onto the name line (owner, 2026-12-06).
export const TITLE_NAME_COLOR = [ 1, 1, 0, 1 ] as const;
// Port-only, custom (server SRO_PVP_QUEUE): a ranked duel's side marks,
// the guild-war emblems the top-centre score pill shows (pvp-duel-view.ts);
// The asset names are reversed. The blue dragon is the first side (the viewer's own, or the first for a spectator).
export const PVP_DUEL_OUR_MARK = "Media/interface/guild/gil_red_dregon.ddj";
export const PVP_DUEL_THEIR_MARK = "Media/interface/guild/gil_blue_tiger.ddj";
// The side mark's square beside a fighter's name, the score pill's size.
const PVP_DUEL_MARK_SIZE = 19;
// The one verb a title format prints the name through.
const TITLE_NAME_VERB = "%s";
// The alpha of an 0xAARRGGBB colour, added to an 0xRRGGBB one.
const OPAQUE = 0xff000000;
// The gap between the title and the name on the board, in pixels.
export const TITLE_NAME_GAP = 4;
// The Hwan title's colour on the name board: bold gold, the colour the
// cap-110 presentation chose for the Blue Berserk grades (#3919). The
// word is the later client's own (hwanTitleKey); the level is the one
// the server's roster tells (hwan-level.ts), the local player's too.
export const HWAN_TITLE_COLOR = [ 1, 0.84, 0.2, 1 ] as const;

/*
================
jobTierColor

Port-only, not native (#3530): the colour a tier title is drawn in -
amber for a King, gold for Gold, pale silver for Silver, mirroring
the metal the tier names. The word itself is job-honor.ts's tierName.
================
*/
export function jobTierColor( tier: number ): UiQuad["color"] {
	switch ( tier ) {
		case 3:
			return [ 1, 0.6, 0.08, 1 ];
		case 2:
			return [ 1, 0.83, 0.25, 1 ];
		case 1:
			return [ 0.8, 0.85, 0.95, 1 ];
		default:
			return [ 1, 1, 1, 1 ];
	}
}

/*
================
titledNameRow

The name board's one line with a title in front: the title's left edge
and the name's, both relative to the board's centre, so the pair is
centred together as one board. With no title the name is centred alone,
exactly as before.
================
*/
export function titledNameRow( titleWidth: number, nameWidth: number ) {
	const lead = titleWidth > 0 ? titleWidth + TITLE_NAME_GAP : 0,
		total = lead + nameWidth,
		left = -(total >> 1);
	return { left, nameLeft: left + lead, total };
}

/*
================
titledDisplayName

The name line's one string for a titled character: the name printed
through the title's format ("<Big Spender> %s"), the later client's
BuildDisplayNameWithTitle shape (it formats the name through the
title record's text, "%s" with no title). No format - no title, or an
id the server's table does not carry - prints the plain name, and so
does a format with no %s in it: a bad row can never blank a nameplate.
================
*/
export function titledDisplayName( name: string, format: string | undefined ): string {
	if ( !format || !name ) return name;
	return format.includes( "%s" ) ? format.replace( "%s", name ) : name;
}

/*
================
boardDisplayName

A staff tag belongs inside the name slot. Keep the title at the edges
so its text stays yellow even on a staff board.
================
*/
export function boardDisplayName(
	entity: Pick<EntityState, "kind" | "name" | "boardName">,
	plainName: string,
	format: string | undefined,
	roster: readonly StaffRosterEntry[] | undefined
): string {
	return titledDisplayName( staffBoardName( entity, plainName, roster ), format );
}

/*
================
visibleTitleFormat

The title format the name line may print for this entity, after the
two title options (#3502 slice 2). The later client's name builder
(0x9689B0) reads option +0x1F for the player's own title and +0x20 for
everyone else's; with the matching option off the title is simply not
indicated and the plain name prints, exactly as an untitled character
prints. The local player is the entity whose gid is the local gid.
================
*/
export function visibleTitleFormat(
	entity: Pick<EntityState, "gid" | "characterTitleFormat">,
	localGid: number | undefined,
	options: Pick<GameOptions, "ownTitle" | "otherTitles">
): string | undefined {
	if ( !entity.characterTitleFormat ) return undefined;
	const shown = entity.gid === localGid ? options.ownTitle : options.otherTitles;
	return shown ? entity.characterTitleFormat : undefined;
}

/*
================
leadColor

The colour of the title nameLineTitleFormat picks: that of a character's own
words (port-only, custom, contracts/decor.ts), else every title's yellow.
================
*/
export function leadColor( lead: DecorWords | undefined ): UiQuad["color"] {
	return lead ? nameColorRgba( lead.color + OPAQUE ) : TITLE_NAME_COLOR;
}

/*
================
nameLineTitleFormat

The one title format a player's name line may print (#3502 slice E):
the worn title's format when the player wears one, else the
Contributor title's format when the server's roster shows this
player. One title sits on the line - the native shape - so the worn
title wins and the Contributor title fills an otherwise untitled
line. Whichever format is picked passes the same own/other title
options visibleTitleFormat keeps, so hiding titles hides the
Contributor title with them. Only players carry the Contributor
title, the local player's own included.
A player's own words (port-only, contracts/decor.ts) come before both,
under the same options.
================
*/
export function nameLineTitleFormat(
	entity: Pick<EntityState, "gid" | "kind" | "name" | "characterTitleFormat">,
	contributorTitles: readonly string[] | undefined,
	localGid: number | undefined,
	options: Pick<GameOptions, "ownTitle" | "otherTitles">,
	decor?: DecorRoster
): string | undefined {
	const rostered = (entity.kind === "player" || entity.kind === "local-player") && !!entity.name &&
		!!contributorTitles?.includes( entity.name );
	const lead = decorOf( entity, decor )?.lead;
	const format = lead ?
		`${lead.text} ${TITLE_NAME_VERB}` :
		entity.characterTitleFormat ?? (rostered ? CONTRIBUTOR_TITLE_FORMAT : undefined);
	if ( !format ) return undefined;
	const shown = entity.gid === localGid ? options.ownTitle : options.otherTitles;
	return shown ? format : undefined;
}

/*
================
nameLineSpans

The name line cut into its coloured runs: what a title format prints
around the name ("Big Spender " ahead of it, for every worn title and
the Contributor title alike) is its own run, drawn in TITLE_NAME_COLOR,
and the name keeps its colour. A line with no title, or one the format
no longer frames, is one run in the name's colour.
================
*/
export function nameLineSpans( line: string, format: string | undefined ): { text: string; title: boolean; }[] {
	const at = format?.indexOf( TITLE_NAME_VERB ) ?? -1;
	const lead = at < 0 ? "" : format!.slice( 0, at ),
		tail = at < 0 ? "" : format!.slice( at + TITLE_NAME_VERB.length );
	const framed = at >= 0 && line.length > lead.length + tail.length && line.startsWith( lead ) &&
		line.endsWith( tail );
	if ( !framed ) return [ { text: line, title: false } ];
	const spans = [ { text: lead, title: true }, {
		text: line.slice( lead.length, line.length - tail.length ),
		title: false
	} ];
	if ( tail ) spans.push( { text: tail, title: true } );
	return spans.filter( span => span.text );
}

/*
================
companionOwnerShown

CICCos 855C40 draws the owner board, and lifts the anchor the status gauge
then uses, only with a non-empty owner name (+78C) and the Options
"Monster names" byte (+E) set (855C51..855C67).
================
*/
function companionOwnerShown( entity: EntityState, options: GameOptions ): boolean {
	return entity.kind === "cos" && !!entity.ownerName && options.monsterNames;
}

/*
================
companionOwnerNameplate

854B54 copies the visible owner's name color into the COS owner board
(+794); with no visible owner, 854C0E paints it white. The spawn's owner
name stays either way.
================
*/
export function companionOwnerNameplate(
	entity: EntityState,
	owner: EntityState | undefined,
	options: GameOptions,
	ownerGuildColour?: UiQuad["color"]
) {
	if ( !companionOwnerShown( entity, options ) ) return null;
	const user = owner?.gid === entity.ownerGid && (owner?.kind === "player" || owner?.kind === "local-player");
	// 854B95..854C21: a guild soldier's owner board deviates. With the
	// owner visible it takes the owner guild label colour (the guild row
	// colour above, computed by the caller for the owner entity), and
	// 854C0C skips the white reset when the owner is absent, so it keeps
	// its own name colour instead of painting white.
	if ( entity.tidWord === GUILD_SOLDIER_TID_WORD ) {
		return {
			text: entity.ownerName ?? "",
			color: user && ownerGuildColour ?
				ownerGuildColour :
				user ?
				nameColorRgba( owner.nameColor ?? NAME_COLOR_WHITE ) :
				nameColorRgba( entity.nameColor ?? NAME_COLOR_WHITE ),
			y: COMPANION_OWNER_Y
		};
	}
	return {
		text: entity.ownerName ?? "",
		color: nameColorRgba( user ? owner.nameColor ?? NAME_COLOR_WHITE : NAME_COLOR_WHITE ),
		y: COMPANION_OWNER_Y
	};
}

/*
================
duelSideMark

Port-only, custom (server SRO_PVP_QUEUE): a running ranked duel's
fighter wears a blue dragon or red tiger inline before the name.
A decided match keeps its record (phase "over") until the next one, so
the emblems end at the verdict, as the score pill does (owner,
2026-12-12: they stayed after the fighters went home).
================
*/
function duelSideMark( entity: EntityState, game: GameplayState ) {
	if ( entity.kind !== "player" && entity.kind !== "local-player" ) return null;
	const match = game.pvpDuel?.match;
	if ( !entity.name || !match || match.phase === "over" ) return null;
	const fighter = match.fighters.find( f => f.name === entity.name );
	return fighter ?
		{ path: nativeImage( fighter.ours ? PVP_DUEL_OUR_MARK : PVP_DUEL_THEIR_MARK ), size: PVP_DUEL_MARK_SIZE } :
		null;
}

/*
================
duelNameSpans

Put the emblem at the start of the name, keeping the role beside it
and both parts of a wrapping title in their own colour.
================
*/
export function duelNameSpans( line: string, format: string | undefined ) {
	return nameLineSpans( line, format ).map( span => ({ ...span, emblem: !span.title }) );
}

/*
================
overheadLayout

85F4A0 dispatches kind 4 independently of the base-name gate. 86B350
consumes 20 pixels for the guild row, then 85F660 consumes 25 for vitals.
================
*/
export function overheadLayout(
	entity: EntityState,
	local: EntityState | undefined,
	game: GameplayState,
	options: GameOptions,
	copy: ( key: string ) => string = () => ""
) {
	const social = game.social, own = entity.gid === game.localGid;
	const guild = own ? social?.guild : undefined, name = own ? guild?.name : entity.guildName;
	const grant = own ? guild?.members.find( m => m.name === social?.localName )?.grant : entity.guildGrantName;
	// 86B974: the guild row (name, grant, officer title) is built only when
	// the active job class (vtable +0xA8) is 4 - a job suit hides the row.
	// The class itself is the entity's word (86AFB0 classifies the spawn's
	// slot-8 suit; the local row carries the same classification), so no
	// equipment walk belongs here: the local entity has none to walk.
	const plain = entity.activeJob === undefined || entity.activeJob === NO_JOB_CLASS;
	// +7E0 is a guild office bit, not a separate attacker/defender team.
	const role = own ? guild?.members.find( m => m.name === social?.localName )?.role : entity.guildWarTeam;
	const roleKey = ({
		1: "COMMANDER",
		2: "SUBCOMMANDER",
		4: "BATTLEMANAGER",
		8: "PRODUCTMANAGER",
		16: "TRAINERMANAGER",
		32: "ENGINEER"
	} as Record<number, string>)[role ?? 0];
	const roleText = roleKey && game.fortress &&
			(fortressActive( game.fortress ) || game.fortress.wars.some( w => w.name === name )) ?
		copy( "UIIT_STT_FORT_GUILD_" + roleKey ) :
		"";
	const guildText = options.guildNames && plain && name ?
		"[" + name + (grant ? " * " + grant : "") + (roleText ? (grant ? "" : " * ") + "(" + roleText + ")" : "") +
		"]" :
		"";
	const color: UiQuad["color"] = name && name === social?.guild?.name ?
		[ 254 / 255, 173 / 255, 46 / 255, 1 ] :
		social?.alliances?.some( g => g.name === name ) ?
		[ 160 / 255, 254 / 255, 104 / 255, 1 ] :
		social?.wars?.some( w => w.name === name ) ?
		[ 1, 0, 0, 1 ] :
		[ 102 / 255, 185 / 255, 1, 1 ];
	// Port-only, not native (#3530): the tier's coloured title in front
	// of a rostered player's name, the local player's own included. The
	// roster (job-honor-tiers.ts) is the server's word; with
	// SRO_JOB_HONOR off no frame arrives and no title ever shows.
	const shownName = entity.boardName ?? entity.name;
	const tier = !plain && (entity.kind === "player" || entity.kind === "local-player") && shownName ?
			game.jobHonorTiers?.get( shownName ) ?? 0 :
			0,
		tierText = tier ? tierName( tier ) : "";
	// The Hwan title (native in the later client, #3919): the title word
	// of the level the server's roster last told for this character, in
	// its race's column of the level table. No level told (a native
	// shard, or a character who never turned blue) - no title.
	const hwanKey = (entity.kind === "player" || entity.kind === "local-player") ?
			hwanTitleKey( game.hwanLevels?.[entity.gid], entity.countryByte9c ) :
			"",
		hwanText = hwanKey ? copy( hwanKey ) : "";
	const status = quickStatus( entity, local, game, options ),
		guildY = guildText ? -20 : 0,
		ownerY = companionOwnerShown( entity, options ) ? COMPANION_OWNER_Y : 0,
		statusY = Math.min( guildY, ownerY ) - (status ? 25 : 0);
	let fortressMark: { path: string; y: number; size?: number; } | null = null;
	const war = game.fortress, team = role, targetGuild = own ? guild?.id : entity.guildId;
	if ( options.fortressNames && war && fortressActive( war ) && targetGuild && (team === 1 || team === 2) ) {
		const localGuild = social?.guild?.id ?? 0,
			verdict = fortressStatus( war, localGuild, targetGuild, social?.alliances?.map( a => a.id ) ?? [] );
		const kind = verdict === 0xc9 || verdict === 0xcb ?
			"fortress" :
			verdict === 0xca || verdict === 0xcc && war.registered.includes( localGuild ) ?
			"defensive" :
			verdict === 0xcc ?
			"aggressive" :
			null;
		if ( kind ) {
			fortressMark = {
				path: nativeImage( "Media/icon/etc/mark_" + kind + (team + 1) + ".ddj" ),
				y: -(options.guildNames ? 64 : 44) - (own ?
					options.ownStatus ? 16 : 0 :
					options.partyStatus && social?.members.some( m => m.name === entity.name ) ?
					16 :
					0)
			};
		}
	}
	const duelMark = duelSideMark( entity, game );
	const ownerFortress = game.fortress?.wars.find( w => w.name === name ),
		fortressCrest = ownerFortress ?
			iconPath( game.fortress?.fortresses.find( f => f.id === ownerFortress.id )?.icon ) :
			null;
	// 751430 / 86A26D: a stall's title rides above the rest (SetOverheadStallTitle, 0xFFFEB5FF).
	// 869750 (SetStallName) stores the title bracketed - "[" + title + "]" - and the
	// spawn row (869DF0) and the 0x30DF open both draw that bracketed form; only the
	// 0x34B7 rename handler passes the raw packet string to the board, the one native
	// slip. entity.titleText stays raw for the stall window; the board brackets here.
	const stallText = entity.appearanceState?.[6] === STALL_TITLE_MODE && entity.titleText ?
			"[" + entity.titleText + "]" :
			"",
		stallY = statusY - (stallText ? STALL_TITLE_RISE : 0);
	// Port-only, not native (#2958): the fifth star shows on the
	// transport's nameplate, five stars in the bag window's row and tint,
	// above every other row; speech rises above it in turn.
	const caravanMark = entity.kind === "cos" && game.caravanStars?.includes( entity.gid ) ?
		{
			path: nativeImage( CARAVAN_STAR_PATH ),
			tint: tradeStarTint( TRADE_STARS_MAX ),
			y: stallY - CARAVAN_STAR_RISE
		} :
		null;
	const speechY = caravanMark ? caravanMark.y : stallY;
	return {
		fortressCrest,
		guildText,
		guildColor: color,
		guildY,
		tierText,
		tierColor: jobTierColor( tier ),
		hwanText,
		hwanColor: HWAN_TITLE_COLOR,
		status,
		statusY,
		speechY,
		duelMark,
		fortressMark,
		caravanMark,
		stallText,
		stallY
	};
}

export type OverheadLayout = ReturnType<typeof overheadLayout>;

/*
================
characterOverheads

Ground items have a separate label pass. They have no character
status, guild, stall or title to resolve, even while Alt is held.
================
*/
export function characterOverheads(
	entities: readonly EntityState[],
	local: EntityState | undefined,
	game: GameplayState | null | undefined,
	options: GameOptions,
	copy: ( key: string ) => string,
	showBoards: boolean
): ReadonlyMap<number, OverheadLayout> {
	const overheads = new Map<number, OverheadLayout>();
	if ( !game ) return overheads;
	for ( let i = 0; i < entities.length; i++ ) {
		const entity = entities[i]!;
		if ( entity.groundItem || flagWarDoor( entity ) ) continue;
		const layout = overheadLayout( entity, local, game, options, copy );
		overheads.set( entity.gid, showBoards ? layout : withoutBoardPass( layout ) );
	}
	return overheads;
}

/*
================
withoutBoardPass

The overhead stack while the /id byte (0xCCB5D8) is clear. 85F5DC branches
past both the name board and the kind-4 overhead pass (vtable+0x3C at
85F5FD), so no guild row, fortress mark or crest, companion-owner row or
quick-status gauge draws, and none of them lifts the board anchor (+0x4E4;
86B350, 855C40 and 85F660 each subtract their row). The +0x464 board (stall
title or speech) is past the branch at 85F609 and still draws, from the
unlifted anchor.
================
*/
export function withoutBoardPass( layout: OverheadLayout ): OverheadLayout {
	const stallY = layout.stallText ? -STALL_TITLE_RISE : 0;
	return {
		...layout,
		fortressCrest: null,
		guildText: "",
		guildY: 0,
		tierText: "",
		hwanText: "",
		status: null,
		statusY: 0,
		duelMark: null,
		fortressMark: null,
		caravanMark: null,
		speechY: stallY,
		stallY
	};
}

// Name-line icons share a character anchor, alpha cut and clip.
export function nameMarkQuad(
	characterAnchor: number,
	texture: string,
	clip: UiQuad["clip"],
	left: number,
	size: number,
	top = -(size >> 1)
): UiQuad {
	return {
		characterAnchor,
		texture,
		clip,
		rect: [ left, top, size, size ],
		alphaCutoff: 128 / 255,
		uv: [ 0, 0, 1, 1 ],
		color: [ 1, 1, 1, 1 ]
	};
}
