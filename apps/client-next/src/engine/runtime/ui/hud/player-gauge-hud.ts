/*
===========================================================================

player-gauge-hud.ts - draw the player and pet mini-info gauges

===========================================================================
*/
import type { UiRect, UiQuad, UiControl } from "@/engine/contracts/ui";
import type { createRetainedLayout } from "@/engine/foundation/ui/retained-layout";
import {
	authoredRect,
	authoredClientRect,
	type AuthoredLayout,
	type AuthoredControl
} from "@/engine/foundation/ui/authored-layout";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import { nativeImage, nativeImageFile } from "@/engine/foundation/assets/native-image-path";
import { gaugeFill } from "@/engine/foundation/ui/progression-bars";
import { vitalWarning } from "@/engine/foundation/ui/vital-warning";
import { playerAbilityValues } from "@/engine/foundation/gameplay/player-stats";
import { pkStatusTooltip } from "@/engine/foundation/gameplay/pk-status";
import { fortressMiniIndicators } from "@/engine/foundation/ui/fortress-mini-info";
import { hwanSkin } from "@/engine/foundation/gameplay/hwan-skin";
import { VIEWPORT_MINIMAP_INSET } from "@/engine/foundation/ui/flagwar-timer-plate";
import { berserkHud } from "@/engine/foundation/ui/berserk-hud";
import { COS_CLASS_ATTACK, cosClass } from "@/engine/foundation/ui/cos-command";
import { petMiniInfo } from "@/engine/foundation/ui/pet-mini-info";
import { buffViewerIcons, petBuffViewer, type SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createGaugePresentation } from "./progression-bars";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { V1696HudData } from "./v1696-resources";
import { RES_LAYOUT_V1696_IMAGE_ROOT } from "@/engine/foundation/ui/res-layout";

// Rectangle tuple width index.
const RECT_WIDTH = 2;
// Rectangle tuple height index.
const RECT_HEIGHT = 3;
// Gap below the compact mini panels.
const COMPACT_PANEL_GAP = 4;
// Port-only: gap between the open stats page and the pet panel moved off it.
const PET_STATS_GAP = 2;
// Port-only: the chat line's room at the bottom, kept free by a panel below the page.
const CHAT_LINE_ROOM = 60;
const NO_SHIFT = [ 0, 0 ] as const;
// Native caution atlas frame interval in milliseconds.
const CAUTION_FRAME_MS = 100;
// Native caution atlas frame count.
const CAUTION_FRAME_COUNT = 8;
// Native caution atlas column count.
const CAUTION_COLUMNS = 4;
// Native caution atlas row count.
const CAUTION_ROWS = 2;
// Native caution atlas cell width in UV space.
const CAUTION_UV_WIDTH = .25;
// Native caution atlas cell height in UV space.
const CAUTION_UV_HEIGHT = .5;
// Number of berserk gauge circles.
const BERSERK_CIRCLES = 5;
// Index of the last berserk gauge circle.
const BERSERK_LAST_CIRCLE = 4;
// Fire animation phase shift per circle.
const BERSERK_FIRE_PHASE = 2;
// Number of frames in the berserk fire animation.
const BERSERK_FIRE_FRAMES = 12;
// Fire atlas cell width.
const BERSERK_FIRE_WIDTH = 16;
// Fire atlas cell height.
const BERSERK_FIRE_HEIGHT = 28;
// Appearance state byte indicating berserk.
const BERSERK_APPEARANCE_INDEX = 2;
// Retail pet health texture right/bottom padding and frame (112x8).
const PET_SHIELD_INSET = 5;
// EntityState job codes, mapped to the later client's two emblem images (0xb39af0).
const JOB_TRADER = 1, JOB_THIEF = 2, JOB_HUNTER = 3;
const JOB_HUNTER_ART = nativeImageFile( RES_LAYOUT_V1696_IMAGE_ROOT + "interface/ifcommon/com_job_hunter_icon" );
const JOB_THIEF_ART = nativeImageFile( RES_LAYOUT_V1696_IMAGE_ROOT + "interface/ifcommon/com_job_teaf_icon" );

/*
================
PlayerGaugeHudDeps
================
*/
export interface PlayerGaugeHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	skin: { v1696(): boolean; revision(): number; };
	v1696: { hud(): V1696HudData | null; };
	gauges: ReturnType<typeof createGaugePresentation>;
	playerLayoutCache: ReturnType<
		typeof createRetainedLayout<{ quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; }>
	>;
	petLayoutCache: ReturnType<
		typeof createRetainedLayout<{ quads: UiQuad[]; controls: UiControl[]; blocks: UiRect[]; paths: string[]; }>
	>;
	experimental: { state(): { saved: { petClickOpensWindow: boolean; statsPageInFront: boolean; }; }; };
	hudCopy: ( key: string ) => string;
	iconPath: ( value: string | undefined ) => string | null;
	skillsOf: ( catalog: readonly SkillMetadata[] | undefined ) => SkillLookup;
	pictureClip: ( face: string, rect: UiRect ) => NonNullable<UiQuad["mask"]>;
	ROOT: string;
	PICTURE_CLIP_PLAYER: string;
	PICTURE_CLIP_PET: string;
}

/*
================
createPlayerGaugeHud
================
*/
export function createPlayerGaugeHud( deps: PlayerGaugeHudDeps ) {
	let abilityDetails = false;
	let skinKey: { revision: number; data: V1696HudData | null; activeJob: number | undefined; } = {
		revision: -1,
		data: null,
		activeJob: undefined
	};
	const { retainedHud, authoredImage, authoredText, authoredButton, rect, buffViewer } = deps.draw;
	const {
		gauges,
		playerLayoutCache,
		petLayoutCache,
		experimental,
		hudCopy,
		iconPath,
		skillsOf,
		pictureClip,
		ROOT,
		PICTURE_CLIP_PLAYER,
		PICTURE_CLIP_PET
	} = deps;
	/*
	================
	drawVital
	================
	*/
	function drawVital(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		vital: "HP" | "MP",
		px: number,
		py: number,
		protection: ReturnType<typeof shieldGauge>,
		hpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		mpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		p: AuthoredLayout
	) {
		const { game, local, character } = view;
		const { paths, quads, full, resources, text } = drawFrame;
		const current = vital === "HP" ? local?.hp : local?.mp,
			max = vital === "HP" ?
				(game?.progression?.stats?.maxHp ?? local?.maxHp ?? character?.maxHp) :
				(game?.progression?.stats?.maxMp ?? local?.maxMp ?? character?.maxMp);
		if ( current === undefined || max === undefined ) return;
		const node = p["GDR_PMI_GAUGE_" + vital]!,
			path = nativeImage( ROOT + "interface/playerminiinfo/pmi_" + vital.toLowerCase() + ".ddj" ),
			value = vital === "HP" ? hpGauge : mpGauge;
		paths.push( path );
		if ( resources.has( path ) ) {
			quads.push(
				...gaugeFill(
					authoredRect( node, px, py ),
					node.uv,
					path,
					value.current,
					value.target,
					full
				)
			);
		}
		if ( vital === "HP" && protection.shield > 0 ) {
			const r = authoredRect( node, px, py );
			quads.push(
				...shieldGaugeFill( [
					r[0] + r[RECT_WIDTH] * protection.start,
					r[1],
					r[RECT_WIDTH] * protection.shield,
					r[RECT_HEIGHT]
				], full )
			);
		}
		let hpText = `${Math.max( 0, Math.min( current, max ) )} / ${max}`;
		if ( vital === "HP" && protection.shield > 0 ) {
			const label = p.GDR_PMI_TXT_HP!, width = authoredClientRect( label, px, py )[RECT_WIDTH];
			const amount = `+${protection.amount}`;
			hpText = [ `${hpText}  ${amount}`, `${current}  ${amount}`, amount ].find(
				value => text.run( value, 0, label.fontIndex ).width <= width
			) ?? amount;
			authoredText(
				drawFrame,
				{ ...p["GDR_PMI_TXT_HP"]!, color: [ 0, 0, 0, 1 ] },
				px + 1,
				py + 1,
				hpText,
				true
			);
		}
		authoredText(
			drawFrame,
			p["GDR_PMI_TXT_" + vital]!,
			px,
			py,
			hpText,
			vital === "HP" && protection.amount > 0
		);
	}

	/*
	================
	drawAbilities
	================
	*/
	function drawAbilities( drawFrame: UiAuthoredFrame, view: HudView, px: number, py: number, p: AuthoredLayout ) {
		const { game, character } = view;
		const { blocks } = drawFrame;
		if ( !abilityDetails ) return;
		authoredImage( drawFrame, p.GDR_PMI_STA_CINFOBG!, px, py );
		blocks.push( authoredRect( p.GDR_PMI_STA_CINFOBG!, px, py ) );
		const stats = game?.progression?.stats,
			values = stats ?
				playerAbilityValues( stats, game?.progression?.level ?? character?.level ?? 1 ) :
				{};
		for (
			const key of [
				"STR",
				"INT",
				"PHYATT",
				"MAGATT",
				"PHYDEF",
				"MAGDEF",
				"HIT",
				"PARRY",
				"PHYBAL",
				"MAGBAL"
			]
		) {
			const node = p["GDR_PMI_TXT_" + key];
			if ( node ) authoredText( drawFrame, node, px, py, hudCopy( node.text ) || node.text );
			const value = values[key + "DAT"];
			if ( value !== undefined ) {
				authoredText( drawFrame, p["GDR_PMI_TXT_" + key + "DAT"]!, px, py, value );
			}
		}
	}

	/*
	================
	drawFortressIndicators
	================
	*/
	function drawFortressIndicators(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		px: number,
		py: number,
		p: AuthoredLayout
	) {
		const { game } = view;
		const { controls, blocks } = drawFrame;
		if ( !game?.fortress ) return;
		for (
			const indicator of fortressMiniIndicators(
				game.fortress,
				!!game.social?.guild,
				hudCopy
			)
		) {
			const node = p[indicator.control];
			if ( !node ) continue;
			authoredImage( drawFrame, node, px, py, indicator.image ?? node.texture );
			const rect = authoredRect( node, px, py );
			controls.push( {
				id: indicator.control,
				kind: "region",
				label: indicator.text,
				helpText: indicator.text,
				rect
			} );
			blocks.push( rect );
		}
	}

	/*
	================
	blue

	Port-only: a Blue Berserk draws the gauge in its blue art (hwan-skin.ts).
	The blue file is requested like any gauge picture; until it is loaded (or if a
	build does not publish it) the plain one draws.
	================
	*/
	function blue( drawFrame: UiAuthoredFrame, view: HudView, path: string ) {
		const art = hwanSkin( path, view.game?.hwanLevel );
		if ( art === path ) return path;
		drawFrame.paths.push( art );
		return drawFrame.resources.has( art ) ? art : path;
	}

	/*
	================
	drawAnimatedBerserk
	================
	*/
	function drawAnimatedBerserk(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		px: number,
		py: number,
		p: AuthoredLayout
	) {
		const { now, berserkStarted } = view;
		const { paths, resources } = drawFrame;
		const animation = berserkHud( now - berserkStarted ),
			burn = blue( drawFrame, view, nativeImage( ROOT + "interface/playerminiinfo/pmi_jahwan_burn.ddj" ) ),
			size = resources.size( burn );
		paths.push( burn );
		for ( let i = 0; i < BERSERK_CIRCLES; i++ ) {
			const circle = p["GDR_PMI_CIRCLE" + i]!, circleArt = blue( drawFrame, view, circle.texture );
			if ( resources.has( circleArt ) && animation.circles[i]! > 0 ) {
				rect(
					drawFrame,
					authoredRect( circle, px, py ),
					[ 1, 1, 1, animation.circles[i]! ],
					circleArt,
					circle.uv
				);
			}
			if ( size && animation.fire[i]! > 0 ) {
				const frame = (animation.frame + i * BERSERK_FIRE_PHASE) % BERSERK_FIRE_FRAMES,
					columns = Math.floor( size[0] / BERSERK_FIRE_WIDTH );
				rect(
					drawFrame,
					authoredRect( p["GDR_PMI_DECO_HWAN_SLOT" + i]!, px, py ),
					[ 1, 1, 1, animation.fire[i]! ],
					burn,
					[
						(frame % columns) * BERSERK_FIRE_WIDTH / size[0],
						Math.floor( frame / columns ) * BERSERK_FIRE_HEIGHT / size[1],
						BERSERK_FIRE_WIDTH / size[0],
						BERSERK_FIRE_HEIGHT / size[1]
					]
				);
			}
		}
		for ( const name of [ "GDR_PMI_HWAN_EFF_FACE", "GDR_PMI_HWAN_EFF_GLOW" ] ) {
			const n = p[name]!, art = blue( drawFrame, view, n.texture );
			if ( resources.has( art ) && animation.glow > 0 ) {
				rect( drawFrame, authoredRect( n, px, py ), [ 1, 1, 1, animation.glow ], art, n.uv );
			}
		}
	}

	/*
	================
	drawStaticBerserk
	================
	*/
	function drawStaticBerserk( drawFrame: UiAuthoredFrame, view: HudView, px: number, py: number, p: AuthoredLayout ) {
		const gauge = view.next!.berserkGauge;
		const { paths } = drawFrame;
		for ( let i = 0; i < Math.min( BERSERK_CIRCLES, gauge?.displayed ?? 0 ); i++ ) {
			const circle = p["GDR_PMI_CIRCLE" + (BERSERK_LAST_CIRCLE - i)]!,
				art = blue( drawFrame, view, circle.texture );
			// The filled ball is requested like any gauge picture: on a cold cache (first login
			// after clearing site data) it was drawn before it loaded and the rings stayed empty
			// until a refresh.
			paths.push( art );
			authoredImage( drawFrame, circle, px, py, art );
		}
	}

	/*
	================
	drawBerserk
	================
	*/
	function drawBerserk( drawFrame: UiAuthoredFrame, view: HudView, px: number, py: number, p: AuthoredLayout ) {
		const { game, berserkActor } = view;
		const next = view.next!, gauge = next.berserkGauge;

		if ( berserkActor ) drawAnimatedBerserk( drawFrame, view, px, py, p );
		else drawStaticBerserk( drawFrame, view, px, py, p );
		if (
			gauge?.displayed === BERSERK_CIRCLES &&
			next.entities.find( e => e.gid === game?.localGid )?.appearanceState?.[BERSERK_APPEARANCE_INDEX] !==
				1
		) {
			const plain = p.GDR_PMI_BTN_JAHWAN!;
			authoredButton(
				drawFrame,
				{ ...plain, texture: blue( drawFrame, view, plain.texture ) },
				px,
				py,
				"berserk",
				"Berserk"
			);
		}
	}

	/*
	================
	drawPlayerSection
	================
	*/
	function drawPlayerSection(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		protection: ReturnType<typeof shieldGauge>,
		hpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		mpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		p: AuthoredLayout,
		root: AuthoredControl,
		jobArt: string
	) {
		const { game, character, local, options, now } = view;
		const next = view.next!;
		const { quads, controls, blocks, paths, full, white, resources } = drawFrame;
		const [px, py] = root.rect;
		authoredImage( drawFrame, root, 0, 0 );
		blocks.push( authoredRect( root, 0, 0 ) );
		// GDR_PMI_SELECT (ID 200) frames the whole panel while the local
		// character is the target, as GDR_QPS_SELECT frames a party slot.
		if ( game?.localGid && game.target === game.localGid ) {
			authoredImage( drawFrame, jobArt ? p.GDR_PMI_SELECT_JOB_STATE! : p.GDR_PMI_SELECT!, px, py );
		}
		// Port-only, not native (v1.696 interface, #5118): job emblem and selected frame (0xb39880, 0xb39af0).
		if ( jobArt && p.GDR_PMI_JOB_MARK ) authoredImage( drawFrame, p.GDR_PMI_JOB_MARK, px, py, jobArt );
		// Clicking the panel anywhere but its buttons selects your own
		// character, so a targeted buff or heal can be aimed at yourself.
		// The buttons are pushed after this control and sit above it.
		if ( game?.localGid ) {
			controls.push( {
				id: "self-target",
				label: "Select yourself",
				kind: "button",
				rect: authoredRect( root, 0, 0 )
			} );
		}
		for ( const vital of [ "HP", "MP" ] as const ) {
			drawVital( drawFrame, view, vital, px, py, protection, hpGauge, mpGauge, p );
		}
		// Native caution atlas: eight 128x32 cells, four columns, 100ms per cell.
		for ( const vital of [ "HP", "MP" ] as const ) {
			const hp = vital === "HP",
				node = p["GDR_PMI_EFFECT_" + vital]!,
				current = hp ? local?.hp : local?.mp,
				max = hp ?
					(game?.progression?.stats?.maxHp ?? local?.maxHp ?? character?.maxHp) :
					(game?.progression?.stats?.maxMp ?? local?.maxMp ?? character?.maxMp);
			paths.push( node.texture );
			if (
				(hp ? options.hpWarning : options.mpWarning) && vitalWarning( current, max ) &&
				resources.has( node.texture )
			) {
				const frame = Math.floor( now / CAUTION_FRAME_MS ) % CAUTION_FRAME_COUNT;
				rect( drawFrame, authoredRect( node, px, py ), white, node.texture, [
					(frame % CAUTION_COLUMNS) / CAUTION_COLUMNS,
					Math.floor( frame / CAUTION_COLUMNS ) / CAUTION_ROWS,
					CAUTION_UV_WIDTH,
					CAUTION_UV_HEIGHT
				] );
			}
		}
		authoredImage( drawFrame, p.GDR_PMI_PICTURE!, px, py, PICTURE_CLIP_PLAYER );
		if ( game?.localGid ) {
			const picture = authoredRect( p.GDR_PMI_PICTURE!, px, py );
			quads.push( {
				portraitGid: game.localGid,
				texture: "__portrait",
				rect: picture,
				uv: [ 0, 0, 1, 1 ],
				color: white,
				clip: full,
				mask: pictureClip( PICTURE_CLIP_PLAYER, picture )
			} );
		}
		const country = game?.guide?.country;
		if ( country === 0 || country === 1 ) {
			authoredImage(
				drawFrame,
				p.GDR_PMI_RACE_MARK!,
				px,
				py,
				nativeImage( ROOT + "interface/ifcommon/com_kindred_" + (country === 0 ? "china" : "europe") + ".ddj" )
			);
		}
		authoredButton(
			drawFrame,
			p.GDR_PMI_BTN_CINFO!,
			px,
			py,
			"ability-details",
			hudCopy( "UIIT_STT_CHARACTER_ABILITY_VIEW_OFF" ) || "See/hide major ability"
		);
		if ( !experimental.state().saved.statsPageInFront ) drawAbilities( drawFrame, view, px, py, p );
		// 6B5150: GDR_PMI_PK shows while any PK counter is non-zero.
		const pkTip = game?.pkStatus && pkStatusTooltip( game.pkStatus, hudCopy );
		if ( pkTip && p.GDR_PMI_PK ) {
			authoredImage( drawFrame, p.GDR_PMI_PK, px, py, nativeImage( ROOT + "icon/etc/stwin_pk.ddj" ) );
			const rect = authoredRect( p.GDR_PMI_PK, px, py );
			controls.push( { id: "GDR_PMI_PK", kind: "region", label: pkTip, helpText: pkTip, rect } );
			blocks.push( rect );
		}
		drawFortressIndicators( drawFrame, view, px, py, p );
		authoredText( drawFrame, p.GDR_PMI_TXT_ID!, px, py, next.session?.character ?? "" );
		const level = game?.progression?.level ?? character?.level;
		if ( level !== undefined ) {
			authoredText(
				drawFrame,
				p.GDR_PMI_TXT_LEVEL!,
				px,
				py,
				(hudCopy( "UIIT_STT_LV_LEVEL" ) || "Lv %d").replace( "%d", String( level ) )
			);
		}
		drawBerserk( drawFrame, view, px, py, p );
		if ( (game?.progression?.statPoints ?? 0) > 0 ) {
			authoredButton(
				drawFrame,
				p.GDR_PMI_BTN_STATUP!,
				px,
				py,
				"select-window:Character-stats",
				"Character"
			);
		}
	}

	/*
	================
	drawPetSection
	================
	*/
	function drawPetSection(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		pet: NonNullable<HudView["pet"]>,
		petPanel: NonNullable<HudView["hudData"]>["player"][string],
		petLayout: NonNullable<NonNullable<HudView["hudData"]>["windows"]["ifpetminiinfo"]>,
		px: number,
		py: number,
		hpPath: string,
		hgpPath: string,
		facePath: string,
		icon: string | null,
		protection: ReturnType<typeof shieldGauge>,
		hpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		hgpGauge: ReturnType<ReturnType<typeof createGaugePresentation>["read"]>,
		cautionFrame: number
	) {
		const { game, petBuffState } = view;
		const { quads, blocks, paths, full, white, resources } = drawFrame;
		authoredImage( drawFrame, petPanel, px, py );
		const [qx, qy] = authoredRect( petPanel, px, py );
		blocks.push( authoredRect( petPanel, px, py ) );
		// 6B3760 backs the picture with pmi_pet_face, an opaque black disc,
		// and 6B3AD0 sets the icon drawn over it, as the player window's
		// portrait sits over pmi_face. Drawn last, the disc hid the icon.
		authoredImage( drawFrame, petLayout.GDR_PET_MINI_PICTURE!, qx, qy, facePath );
		if ( icon ) {
			paths.push( icon );
			if ( resources.has( icon ) ) {
				const picture = authoredRect( petLayout.GDR_PET_MINI_PICTURE!, qx, qy );
				quads.push( {
					rect: picture,
					texture: icon,
					uv: [ 0, 0, 1, 1 ],
					color: white,
					clip: full,
					mask: pictureClip( facePath, picture )
				} );
			}
		}
		authoredText(
			drawFrame,
			petLayout.GDR_PET_MINI_TXT_NAME!,
			qx,
			qy,
			pet.name?.length ? pet.name : hudCopy( "UIIT_STT_COSNEWUI_TITLE" )
		);
		authoredText(
			drawFrame,
			petLayout.GDR_PET_MINI_TXT_LEVEL!,
			qx,
			qy,
			hudCopy( "UIIT_STT_LV_LEVEL" ).replace( "%d", String( pet.level ) )
		);
		// A zero-size CIFGauge takes its texture's size (112x8).
		for (
			const [node, path, value] of [
				[ petLayout.GDR_PET_MINI_GAUGE_HP!, hpPath, hpGauge ],
				[ petLayout.GDR_PET_MINI_GAUGE_HGP!, hgpPath, hgpGauge ]
			] as const
		) {
			paths.push( path );
			if ( !resources.has( path ) ) continue;
			const size = resources.size( path ), [gx, gy] = authoredRect( node, qx, qy );
			if ( !size ) continue;
			const [gw, gh] = size;
			quads.push(
				...gaugeFill( [ gx, gy, gw, gh ], node.uv, path, value.current, value.target, full )
			);
			if ( path === hpPath && protection.shield > 0 ) {
				quads.push(
					...shieldGaugeFill(
						[ gx + gw * protection.start, gy, gw * protection.shield, gh ],
						// Retail 112x8 texture: 3px transparent padding plus a 1px black frame.
						[ gx + 1, gy + 1, gw - PET_SHIELD_INSET, gh - PET_SHIELD_INSET ]
					)
				);
			}
		}
		// Native caution atlas: eight 128x32 cells, four columns, 100ms per cell.
		const caution = petLayout.GDR_PET_MINI_EFFECT_HP!;
		paths.push( caution.texture );
		if ( cautionFrame >= 0 && resources.has( caution.texture ) ) {
			rect( drawFrame, authoredRect( caution, qx, qy ), white, caution.texture, [
				(cautionFrame % CAUTION_COLUMNS) / CAUTION_COLUMNS,
				Math.floor( cautionFrame / CAUTION_COLUMNS ) / CAUTION_ROWS,
				CAUTION_UV_WIDTH,
				CAUTION_UV_HEIGHT
			] );
		}
		// 6B3A00 / 6B3920: GDR_PET_MINI_BUFF (child 30, 7x17, 14x14, 1+1 rows).
		// Both pass NULL (0) as the CICharactor* to AddAbnormal / OnTickAndRender,
		// so abnormal cells carry no grade.
		if ( petLayout.GDR_PET_MINI_BUFF ) {
			const buff = authoredRect( petLayout.GDR_PET_MINI_BUFF, qx, qy );
			buffViewer(
				drawFrame,
				"pet-buff:",
				buffViewerIcons(
					petBuffViewer(),
					petBuffState!,
					pet.gid,
					skillsOf( game?.skillCatalog ),
					{ unlevelled: true }
				),
				buff[0],
				buff[1]
			);
		}
	}

	/*
	================
	petShift

	How far the pet panel sits from its native place. Natively the open
	stats page and the pet panel share the same corner and the panel covers
	the page's first rows. Port-only (Experimental statsPageInFront): the
	panel stands right of the page for as long as the page is open, clear of
	the party board and the chat under it. Where the screen or the minimap
	leaves no room for that, it stands below the page, over the party board.
	A window too low for either keeps it beside the page, over the minimap.
	================
	*/
	function petShift(
		player: AuthoredLayout,
		petPanel: AuthoredControl,
		root: UiRect,
		right: number,
		bottom: number
	): readonly [number, number] {
		const stats = player.GDR_PMI_STA_CINFOBG;
		if ( !abilityDetails || !stats || !experimental.state().saved.statsPageInFront ) return NO_SHIFT;
		const page = authoredRect( stats, root[0], root[1] ), pet = authoredRect( petPanel, root[0], root[1] );
		const beside = Math.max( root[0] + root[RECT_WIDTH], page[0] + page[RECT_WIDTH] ) + PET_STATS_GAP;
		const below = page[1] + page[RECT_HEIGHT] + PET_STATS_GAP;
		if ( beside + pet[RECT_WIDTH] > right && below + pet[RECT_HEIGHT] <= bottom ) return [ 0, below - pet[1] ];
		return [ beside - pet[0], page[1] - pet[1] ];
	}

	/*
	================
	petControlsBottom
	================
	*/
	function petControlsBottom( drawFrame: UiAuthoredFrame, petControlStart: number, targetBottom: number ): number {
		const { controls } = drawFrame;
		for ( let i = petControlStart; i < controls.length; i++ ) {
			targetBottom = Math.max(
				targetBottom,
				controls[i]!.rect[1] + controls[i]!.rect[RECT_HEIGHT] + COMPACT_PANEL_GAP
			);
		}
		return targetBottom;
	}

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ): number {
		const {
			hudData,
			game,
			compact,
			character,
			next: nextView,
			local,
			options,
			now,
			layoutResourcesRevision,
			berserkActor,
			berserkFrame,
			petBuffState
		} = view;
		const next = nextView!;
		const gauge = next.berserkGauge;
		// Port-only, not native (v1.696 interface, #5118): compact and unavailable layouts retain v1.150.
		const later = !compact && deps.skin.v1696() ? deps.v1696.hud() : null;
		const laterPlayer = later?.layouts.ifplayerminiinfo, laterPet = later?.layouts.ifpetminiinfo;
		const useLater = !!laterPlayer && !!laterPet;
		const playerLayout = useLater ? laterPlayer : hudData?.player;
		const playerRoot = (useLater && later?.layouts.ginterface?.GDR_PLAYER_MINI_INFO) ||
			hudData?.root.GDR_PLAYER_MINI_INFO;
		const skinRevision = deps.skin.revision();
		const { w, h, hover, pressed, focus, controls } = drawFrame;
		let targetBottom = view.targetBottom;
		if ( compact && hudData ) {
			const player = playerRoot!.rect;
			targetBottom = player[1] + player[RECT_HEIGHT] + COMPACT_PANEL_GAP;
		}
		const localEntity = hudData ? next.entities.find( e => e.gid === game?.localGid ) : undefined;
		const activeJob = useLater ? localEntity?.activeJob : undefined;
		if ( skinKey.revision !== skinRevision || skinKey.data !== later || skinKey.activeJob !== activeJob ) {
			skinKey = { revision: skinRevision, data: later, activeJob };
		}
		// Trader uses the hunter icon as a port default (v1.696 has two job codes).
		const jobArt = useLater && (activeJob === JOB_TRADER || activeJob === JOB_HUNTER) ?
			JOB_HUNTER_ART :
			useLater && activeJob === JOB_THIEF ?
			JOB_THIEF_ART :
			"";
		if ( hudData && playerLayout && playerRoot ) {
			const hpMax = game?.progression?.stats?.maxHp ?? local?.maxHp ?? character?.maxHp,
				mpMax = game?.progression?.stats?.maxMp ?? local?.maxMp ?? character?.maxMp;
			const protection = shieldGauge(
				localEntity,
				(local?.hp ?? 0) / Math.max( 1, hpMax ?? 1 ),
				next.simulationTimeMs ?? 0,
				hpMax
			);
			const warning = (options.hpWarning && vitalWarning( local?.hp, hpMax )) ||
				(options.mpWarning && vitalWarning( local?.mp, mpMax ));
			view.cautionVisible = !!warning;
			const hpGauge = gauges.read(
					"mini-hp",
					game?.localGid ?? 0,
					protection.health,
					"empty"
				),
				mpGauge = gauges.read(
					"mini-mp",
					game?.localGid ?? 0,
					(local?.mp ?? 0) / Math.max( 1, mpMax ?? 1 ),
					"empty"
				);
			retainedHud( drawFrame, playerLayoutCache, [
				hudData,
				skinKey,
				layoutResourcesRevision,
				w,
				h,
				hover,
				pressed,
				focus,
				abilityDetails,
				experimental.state().saved.statsPageInFront,
				options.hpWarning,
				options.mpWarning,
				warning ? Math.floor( now / CAUTION_FRAME_MS ) % CAUTION_FRAME_COUNT : -1,
				local?.hp,
				protection.amount,
				protection.shield,
				local?.mp,
				hpMax,
				mpMax,
				hpGauge.current,
				hpGauge.target,
				mpGauge.current,
				mpGauge.target,
				game?.localGid,
				game?.target === game?.localGid,
				game?.fortress,
				// GDR_PMI_PK and its tooltip (6B5150).
				game?.pkStatus,
				game?.social?.guild,
				game?.guide?.country,
				next.session?.character,
				game?.progression?.level ?? character?.level,
				game?.progression?.statPoints,
				gauge?.displayed,
				berserkActor,
				berserkFrame,
				...(abilityDetails ? Object.values( game?.progression?.stats ?? {} ) : [])
			], () => {
				drawPlayerSection( drawFrame, view, protection, hpGauge, mpGauge, playerLayout, playerRoot, jobArt );
			} );
		}
		// CIFPetMiniInfo (6B3AD0 / 6B34C0): the attack pet's panel, child 100
		// of the player mini window.
		const attackCosGid = game?.cosRecords?.find( r => cosClass( r.band ) === COS_CLASS_ATTACK )?.gid;
		const pet = hudData && game ?
			petMiniInfo(
				game.cosRecords,
				hudData.cosReferences,
				game.petTraining,
				attackCosGid !== undefined ?
					next.entities.find( e => e.gid === attackCosGid )?.petResolve :
					undefined,
				next.simulationTimeMs ?? 0
			) :
			null;
		view.pet = pet;
		view.statsPage = null;
		if ( abilityDetails && experimental.state().saved.statsPageInFront && playerLayout && playerRoot ) {
			const [left, top] = playerRoot.rect;
			view.statsPage = frame => drawAbilities( frame, view, left, top, playerLayout );
		}
		view.petRect = null;
		// The later SP-gain button is not drawn: its use is untraced.
		const petPanel = playerLayout?.GDR_PMI_PET_MINI_INFO,
			petLayout = useLater ? laterPet : hudData?.windows.ifpetminiinfo;
		if ( hudData && playerRoot && pet && petPanel && petLayout ) {
			const [shiftX, shiftY] = petShift(
				playerLayout,
				petPanel,
				playerRoot.rect,
				compact ? w : w - VIEWPORT_MINIMAP_INSET,
				h - CHAT_LINE_ROOM
			);
			const px = playerRoot.rect[0] + shiftX, py = playerRoot.rect[1] + shiftY;
			const petRect = view.petRect = authoredRect( petPanel, px, py );
			if ( compact ) {
				targetBottom = Math.max( targetBottom, petRect[1] + petRect[RECT_HEIGHT] + COMPACT_PANEL_GAP );
			}
			if ( experimental.state().saved.petClickOpensWindow ) {
				controls.push( {
					id: "pet-mini-open",
					label: pet.name?.length ? pet.name : hudCopy( "UIIT_STT_COSNEWUI_TITLE" ),
					kind: "button",
					rect: petRect
				} );
			}
			const hpPath = nativeImage( ROOT + "interface/playerminiinfo/pmi_pet_hp.ddj" ),
				hgpPath = nativeImage( ROOT + "interface/playerminiinfo/pmi_pet_hgp.ddj" ),
				facePath = PICTURE_CLIP_PET,
				icon = iconPath( pet.icon ),
				protection = shieldGauge(
					next.entities.find( e => e.gid === pet.gid ),
					pet.hp ?? 0,
					next.simulationTimeMs ?? 0
				),
				hpGauge = gauges.read( "pet-mini-hp", pet.gid, protection.health, "empty" ),
				hgpGauge = gauges.read( "pet-mini-hgp", pet.gid, pet.hgp, "empty" ),
				cautionFrame = pet.caution ? Math.floor( now / CAUTION_FRAME_MS ) % CAUTION_FRAME_COUNT : -1,
				petControlStart = controls.length,
				petQuadStart = drawFrame.quads.length;
			retainedHud( drawFrame, petLayoutCache, [
				hudData,
				skinKey,
				layoutResourcesRevision,
				px,
				py,
				pet.gid,
				pet.name,
				pet.level,
				protection.amount,
				protection.shield,
				icon,
				hpGauge.current,
				hpGauge.target,
				hgpGauge.current,
				hgpGauge.target,
				cautionFrame,
				petBuffState,
				game?.skillCatalog
			], () => {
				drawPetSection(
					drawFrame,
					view,
					pet,
					petPanel,
					petLayout,
					px,
					py,
					hpPath,
					hgpPath,
					facePath,
					icon,
					protection,
					hpGauge,
					hgpGauge,
					cautionFrame
				);
			} );
			if ( compact ) {
				targetBottom = petControlsBottom( drawFrame, petControlStart, targetBottom );
			}
			const page = view.statsPage;
			if ( page && shiftY > 0 ) {
				const moved = drawFrame.quads.splice( petQuadStart );
				view.statsPage = frame => {
					page( frame );
					frame.quads.push( ...moved );
				};
			}
		}
		return targetBottom;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( id === "ability-details" ) abilityDetails = !abilityDetails;
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	resetAbilityDetails
	================
	*/
	function resetAbilityDetails() {
		abilityDetails = false;
	}
	return { draw, activate, resetAbilityDetails };
}
