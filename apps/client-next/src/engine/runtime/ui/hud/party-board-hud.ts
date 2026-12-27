/*
===========================================================================

party-board-hud.ts - draw the quick party board and caravan lead badges

===========================================================================
*/
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import { caravanLeadToggle } from "@/engine/foundation/gameplay/caravan-hire";
import type { UiControl, UiRect, UiQuad } from "@/engine/contracts/ui";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { DESKTOP_HEIGHT, fitUiGroup } from "@/engine/foundation/ui/layout";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import {
	partyColumns,
	partyRoomiest,
	partyDistanceShade,
	partyMembers,
	partyLocalPose,
	partyOverlay,
	partyPortraitGid,
	partyRosterPose,
	partyShadeImage,
	partyShadeImages
} from "@/engine/foundation/ui/party-overlay";
import { systemMessageBounds } from "@/engine/foundation/ui/system-message-layout";
import { buffViewerIcons, partyBuffViewer, type SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import { caravanLeadCaption } from "./caravan-hire-window";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";

// Rectangle tuple width index.
const RECT_WIDTH = 2;
// Rectangle tuple height index.
const RECT_HEIGHT = 3;
// Authored quick-party row width.
const ROW_WIDTH = 122;
// Authored quick-party row height.
const ROW_HEIGHT = 40;
// Caravan lead badge width and height.
const BADGE_SIZE = 12;
// Highlight extends one pixel around the badge.
const BADGE_HIGHLIGHT_SIZE = 14;
// Lead highlight green channel.
const BADGE_HIGHLIGHT_GREEN = 0.84;
// Lead highlight blue channel.
const BADGE_HIGHLIGHT_BLUE = 0.4;
// Lead highlight opacity.
const BADGE_HIGHLIGHT_ALPHA = 0.35;
// Hovered lead badge opacity.
const BADGE_HOVER_ALPHA = 0.85;
// Inactive lead badge color component.
const BADGE_INACTIVE_COLOR = 0.75;
// Inactive lead badge opacity.
const BADGE_INACTIVE_ALPHA = 0.4;
// Badge row vertical offset.
const BADGE_ROW_Y = 39;
// Self badge gap below the MP bar.
const BADGE_SELF_GAP = 2;
// The chat's right edge (chat-layout.ts, 399 wide from the screen's left).
const CHAT_RIGHT = 400;
// Port-only, not native (#2406): the widest band the touch layout's board
// may occupy, on the left of the screen.
const PARTY_BAND_MAX_WIDTH = 480;
// Index of the blocks length in a [quads, controls, blocks] draw mark.
const MARK_BLOCKS = 2;

// Party target route prefix length.
const PARTY_TARGET_PREFIX_LENGTH = 13;
// Caravan lead route prefix length.
const CARAVAN_LEAD_PREFIX_LENGTH = 13;

/*
================
PartyBoardHudDeps
================
*/
export interface PartyBoardHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	hudCopy: ( key: string ) => string;
	iconPath: ( value: string | undefined ) => string | null;
	skillsOf: ( catalog: readonly SkillMetadata[] | undefined ) => SkillLookup;
	pictureClip: ( face: string, rect: UiRect ) => NonNullable<UiQuad["mask"]>;
	ROOT: string;
	PICTURE_CLIP_QUICK_PARTY: string;
	/** The system message panel's height in text groups. */
	statusRows(): number;
	sendGameplay( command: GameplayCommand ): void;
	caravanHireLeadRequest( name: string ): Extract<GameplayCommand, { kind: "caravan-hire"; }>;
}

/*
================
freeBand

A band's size, never empty: an empty one would invert the board's fit.
================
*/
function freeBand( width: number, height: number ): readonly [number, number] {
	return [ Math.max( 1, width ), Math.max( 1, height ) ];
}

/*
================
createPartyBoardHud
================
*/
export function createPartyBoardHud( deps: PartyBoardHudDeps ) {
	const { authoredGauge, authoredImage, authoredText, rect, image, buffViewer } = deps.draw;
	const { hudCopy, iconPath, skillsOf, pictureClip, ROOT, PICTURE_CLIP_QUICK_PARTY } = deps;
	/*
	================
	caravanLeadBadge

	Port-only, not native: who leads a hirer's hired Traders is a toggle
	on the party board (caravan-hire.ts, operation 2). Each hired
	Trader's row and the hirer's own panel carry the native trader job
	mark (com_job_merchant): lit on the one who leads, dimmed on the
	others, brightening under the pointer; the tooltip says what a
	click does. Clicking a dimmed mark hands that member the lead;
	clicking the lit one toggles it back (to the hirer, or from the
	hirer to the first hired Trader).
	================
	*/
	function caravanLeadBadge(
		drawFrame: UiAuthoredFrame,
		caravanLead: NonNullable<HudView["game"]>["caravanLead"],
		caravanLeadIcon: string,
		x: number,
		y: number,
		name: string,
		display: string,
		self = false
	) {
		const { paths, controls, blocks, white, hover } = drawFrame;
		const leads = caravanLead?.leader.toLowerCase() === name.toLowerCase(),
			id = "caravan-lead:" + name,
			r: UiRect = [ x, y, BADGE_SIZE, BADGE_SIZE ];
		paths.push( caravanLeadIcon );
		if ( leads ) {
			rect( drawFrame, [ x - 1, y - 1, BADGE_HIGHLIGHT_SIZE, BADGE_HIGHLIGHT_SIZE ], [
				1,
				BADGE_HIGHLIGHT_GREEN,
				BADGE_HIGHLIGHT_BLUE,
				BADGE_HIGHLIGHT_ALPHA
			] );
		}
		image(
			drawFrame,
			r,
			caravanLeadIcon,
			leads ?
				white :
				hover === id ?
				[ 1, 1, 1, BADGE_HOVER_ALPHA ] :
				[ BADGE_INACTIVE_COLOR, BADGE_INACTIVE_COLOR, BADGE_INACTIVE_COLOR, BADGE_INACTIVE_ALPHA ]
		);
		const caption = caravanLeadCaption( leads, self, display, hudCopy );
		controls.push( {
			id,
			label: caption.label,
			helpText: caption.help,
			kind: "button",
			rect: r,
			selected: leads
		} );
		blocks.push( r );
	}

	/*
	================
	drawRow
	================
	*/
	function drawRow(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		row: ReturnType<typeof partyOverlay>[number],
		localPose: ReturnType<typeof partyLocalPose>,
		nativeBoard: boolean,
		caravanLead: NonNullable<HudView["game"]>["caravanLead"],
		caravanLeadIcon: string
	) {
		const hudData = view.hudData!, game = view.game!, next = view.next!;
		const { options, partyBuffStates } = view;
		const slot = hudData.windows.ifquickpartyslot!;
		const { quads, controls, blocks, paths, full, white } = drawFrame;
		const [x, y] = row.position;
		authoredImage(
			drawFrame,
			{ ...hudData.windows.ifquickpartywnd!.GDR_QPB_SLOT_0!, rect: [ 0, 0, ROW_WIDTH, ROW_HEIGHT ] },
			x,
			y
		);
		// The authored selection image has an opaque interior. Treat it
		// as row backing so selecting a member cannot cover their data.
		if ( row.entity && row.entity.gid === game.target ) {
			authoredImage( drawFrame, slot.GDR_QPS_SELECT!, x, y );
		}
		authoredText( drawFrame, slot.GDR_QPS_TXT_ID!, x, y, row.member.name );
		const protection = shieldGauge( row.entity, row.hp, next.simulationTimeMs ?? 0 );
		authoredGauge(
			drawFrame,
			"quick-party-hp:" + row.member.id,
			row.member.id,
			slot.GDR_QPS_GAUGE_HP!,
			x,
			y,
			protection.health
		);
		if ( protection.shield > 0 ) {
			const r = authoredRect( slot.GDR_QPS_GAUGE_HP!, x, y );
			quads.push(
				...shieldGaugeFill( [
					r[0] + r[RECT_WIDTH] * protection.start,
					r[1],
					r[RECT_WIDTH] * protection.shield,
					r[RECT_HEIGHT]
				], full )
			);
		}
		authoredGauge(
			drawFrame,
			"quick-party-mp:" + row.member.id,
			row.member.id,
			slot.GDR_QPS_GAUGE_MP!,
			x,
			y,
			row.mp
		);
		const race = row.member.country ?? row.entity?.countryByte9c;
		if ( race === 0 || race === 1 ) {
			authoredImage(
				drawFrame,
				slot.GDR_QPS_PARTY_RACE_MARK!,
				x,
				y,
				nativeImage( ROOT + "interface/ifcommon/com_kindred_" + (race === 0 ? "china" : "europe") + "16.ddj" )
			);
		}
		if ( row.leader ) authoredImage( drawFrame, slot.GDR_QPS_PARTY_LEADER!, x, y );
		const picture = authoredRect( slot.GDR_QPS_PICTURE!, x, y );
		paths.push( PICTURE_CLIP_QUICK_PARTY );
		quads.push( {
			portraitGid: partyPortraitGid( row.member.id ),
			texture: "__portrait",
			rect: picture,
			uv: [ 0, 0, 1, 1 ],
			color: white,
			clip: full,
			mask: pictureClip( PICTURE_CLIP_QUICK_PARTY, picture )
		} );
		// 5BD0A0: a visible member is measured at its live pose, one
		// out of view at its roster record.
		const shade = localPose ?
			partyShadeImage(
				partyDistanceShade( localPose, row.entity ?? partyRosterPose( row.member ) )
			) :
			null;
		if ( shade ) authoredImage( drawFrame, slot.GDR_QPS_STATUS!, x, y, nativeImage( ROOT + shade ) );
		if ( row.entity ) {
			const r: UiRect = [ x, y, ROW_WIDTH, ROW_HEIGHT ];
			controls.push( {
				id: "party-target:" + row.entity.gid,
				label: row.member.name,
				kind: "button",
				rect: r,
				selected: row.entity.gid === game.target
			} );
			blocks.push( r );
		}
		const leadRow = caravanLead?.candidates.find( c => c.name.toLowerCase() === row.member.name.toLowerCase() );
		// On the mastery icons' line under the MP bar, right-aligned to it.
		if ( leadRow ) {
			const mp = authoredRect( slot.GDR_QPS_GAUGE_MP!, x, y );
			caravanLeadBadge(
				drawFrame,
				caravanLead,
				caravanLeadIcon,
				mp[0] + mp[RECT_WIDTH] - BADGE_SIZE,
				y + BADGE_ROW_Y,
				leadRow.name,
				leadRow.display
			);
		}
		// The member's two main masteries: roster data, so they show for a member
		// out of view and without the buff preference.
		for ( const entry of row.masteries ) {
			const mastery = hudData.skillUi.masteries.find( m => m.id === entry.id );
			if ( !mastery ) continue;
			const path = iconPath( mastery.icon ), r: UiRect = [ ...entry.rect ];
			if ( path ) image( drawFrame, r, path );
			controls.push( {
				id: "party-mastery:" + row.member.id + ":" + entry.id,
				label: hudCopy( mastery.name ),
				helpText: hudCopy( mastery.name ),
				kind: "region",
				rect: r
			} );
		}
		// 5BA840 passes no character, so party abnormal cells carry no grade.
		const buff = authoredRect( slot.GDR_QPS_PARTY_BUFF!, x, y ),
			state = partyBuffStates.get( row.member.id );
		if ( options.partyBuffs && nativeBoard && row.entity && state ) {
			buffViewer(
				drawFrame,
				"party-buff:" + row.member.id + ":",
				buffViewerIcons(
					partyBuffViewer(),
					state,
					row.entity.gid,
					skillsOf( game.skillCatalog ),
					{ unlevelled: true }
				),
				buff[0],
				buff[1]
			);
		}
	}

	/*
	================
	desktopBands

	The free bands above the chat in a small desktop window: up to the chat's
	right edge, where the extended skill bar's lane begins, and beside or
	above the system messages where their panel reaches up to the board.
	================
	*/
	function desktopBands( w: number, h: number, left: number, top: number, floor: number ) {
		const right = Math.min( w, CHAT_RIGHT ),
			[messagesLeft, messagesTop] = systemMessageBounds( w, h, deps.statusRows() );
		if ( messagesTop >= floor || messagesLeft >= right ) return [ freeBand( right - left, floor - top ) ];
		return [ freeBand( right - left, messagesTop - top ), freeBand( messagesLeft - left, floor - top ) ];
	}

	/*
	================
	sharesWithChat

	Whether a board stands above the chat in a desktop window too short for
	both at full size. At the original's smallest height and above, the board
	keeps the original's own place.
	================
	*/
	function sharesWithChat( game: HudView["game"], h: number ): boolean {
		return h < DESKTOP_HEIGHT && !!game?.social?.leader && partyMembers( game ).length > 0;
	}

	/*
	================
	leftOf

	What a panel in front leaves to click of one board control: all of it, its
	part left of the panel, or nothing.
	================
	*/
	function leftOf( control: UiControl, front: UiRect ): UiControl[] {
		const [x, y, width, height] = control.rect;
		if ( x + width <= front[0] || x >= front[0] + front[RECT_WIDTH] ) return [ control ];
		if ( y + height <= front[1] || y >= front[1] + front[RECT_HEIGHT] ) return [ control ];
		return x < front[0] ? [ { ...control, rect: [ x, y, front[0] - x, height ] } ] : [];
	}

	/*
	================
	draw

	The board, then the stats page (and a pet panel below it) where that page
	stays in front.
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ): number {
		const { controls, blocks } = drawFrame, firstControl = controls.length;
		const bottom = drawBoard( drawFrame, view );
		if ( !view.statsPage ) return bottom;
		view.statsPage( drawFrame );
		const page = blocks.at( -1 )!, pet = view.petRect;
		const free = controls.splice( firstControl ).flatMap( control => leftOf( control, page ) );
		controls.push( ...pet ? free.flatMap( control => leftOf( control, pet ) ) : free );
		return bottom;
	}

	/*
	================
	drawBoard
	================
	*/
	function drawBoard( drawFrame: UiAuthoredFrame, view: HudView ): number {
		const { hudData, game, compact, next: nextView, options, partyFloor } = view;
		const next = nextView!;
		const { w, h, quads, controls, blocks, paths, full } = drawFrame;
		let targetBottom = view.targetBottom;
		const caravanLead = game?.caravanLead;
		const caravanLeadIcon = nativeImage( ROOT + "interface/ifcommon/com_job_merchant.ddj" );
		if ( !hudData || !game?.social?.leader ) return targetBottom;
		const origin = authoredRect( hudData.root.GDR_QUICKPARTYBOARD!, 0, 0 ),
			localPose = partyLocalPose( game, next.entities );
		for ( const shadeImage of partyShadeImages() ) paths.push( nativeImage( ROOT + shadeImage ) );
		// Port-only, not native: at the original's smallest screen mode and
		// above, the board wraps exactly as authored. Below it the fixed
		// 230px bottom reserve would wrap every row into its own column
		// marching across the screen, so the board is placed without its
		// buff rows in a bounded left band and scaled into it.
		const nativeBoard = !compact && h >= DESKTOP_HEIGHT;
		let partyMark: readonly [number, number, number] | null = null,
			partyTop = origin[1],
			partyHeight = 0,
			partyWidth = 0;
		let rows: ReturnType<typeof partyOverlay>;
		if ( nativeBoard ) {
			rows = partyOverlay( game, next.entities, h, origin[0], origin[1], options.partyBuffs );
		} else {
			partyTop = compact ? Math.max( origin[1], targetBottom ) : origin[1];
			[partyWidth, partyHeight] = compact ?
				freeBand( Math.min( w, PARTY_BAND_MAX_WIDTH ) - origin[0], partyFloor - partyTop ) :
				partyRoomiest( partyMembers( game ).length, desktopBands( w, h, origin[0], partyTop, partyFloor ) );
			partyMark = [ quads.length, controls.length, blocks.length ];
			rows = partyOverlay(
				game,
				next.entities,
				h,
				origin[0],
				partyTop,
				false,
				partyColumns( partyMembers( game ).length, partyWidth, partyHeight )
			);
		}
		for ( const row of rows ) {
			drawRow( drawFrame, view, row, localPose, nativeBoard, caravanLead, caravanLeadIcon );
		}
		if ( partyMark ) {
			fitUiGroup(
				quads,
				controls,
				partyMark[0],
				partyMark[1],
				[ origin[0], partyTop, partyWidth, partyHeight ],
				full,
				{ blocks, firstBlock: partyMark[MARK_BLOCKS], leaveWhenFits: true, alignLeft: true }
			);
		}
		if ( partyMark && compact ) {
			// The touch layout's left stack (pets overlay, telemetry,
			// banners) continues below the fitted board.
			let boardBottom = partyTop;
			for ( let i = partyMark[0]; i < quads.length; i++ ) {
				boardBottom = Math.max( boardBottom, quads[i]!.rect[1] + quads[i]!.rect[RECT_HEIGHT] );
			}
			targetBottom = Math.max( targetBottom, boardBottom );
		}
		// The hirer itself is not on the board: its badge sits under its
		// own panel.
		const self = caravanLead?.candidates[0],
			mini = hudData.root.GDR_PLAYER_MINI_INFO,
			mpNode = hudData.player.GDR_PMI_GAUGE_MP;
		if ( self && mini && mpNode ) {
			// Right under the panel's MP bar, right-aligned to it.
			const mp = authoredRect( mpNode, mini.rect[0], mini.rect[1] );
			caravanLeadBadge(
				drawFrame,
				caravanLead,
				caravanLeadIcon,
				mp[0] + mp[RECT_WIDTH] - BADGE_SIZE,
				mp[1] + mp[RECT_HEIGHT] + BADGE_SELF_GAP,
				self.name,
				"You",
				true
			);
		}
		return targetBottom;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string, game: HudView["game"] ): HudActivation {
		if ( id.startsWith( "party-target:" ) ) {
			deps.sendGameplay( { kind: "select", gid: Number( id.slice( PARTY_TARGET_PREFIX_LENGTH ) ) } );
		} else if ( id.startsWith( "caravan-lead:" ) ) {
			// A toggle: the lit mark hands the lead back (a Trader's to the
			// hirer, the hirer's to its first hired Trader).
			const lead = game?.caravanLead, name = id.slice( CARAVAN_LEAD_PREFIX_LENGTH );
			const target = lead ? caravanLeadToggle( lead, name ) : name;
			if ( target ) deps.sendGameplay( deps.caravanHireLeadRequest( target ) );
		} else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	return { draw, sharesWithChat, activate };
}
