/*
===========================================================================

target-window-hud.ts - draw the current target window and its buffs

===========================================================================
*/
import { jobWarCaravan } from "@/engine/foundation/gameplay/jobwar";
import { TRACE_ACTION_ID } from "@/engine/foundation/gameplay/quickslots";
import type { GameplayCommand } from "@/engine/contracts/gameplay";
import type { UiRect } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import type { SkillMetadata } from "@/engine/foundation/gameplay/skill-catalog";
import { authoredRect, authoredClientRect, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { petReference } from "@/engine/foundation/ui/pet-training";
import { targetStatus, compactTargetStatus, fortressTargetKind } from "@/engine/foundation/ui/target-status";
import { shieldGauge, shieldGaugeFill } from "@/engine/foundation/ui/shield-gauge";
import { targetPetBuffs } from "@/engine/foundation/ui/buff-board";
import { buffViewerIcons, targetBuffViewer, type SkillLookup } from "@/engine/foundation/ui/buff-viewer";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { createHudDraw } from "./hud-draw";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { V1696HudData } from "./v1696-resources";

const TRACE_WIDTH = 116;
const TRACE_ROW = 26;
const TRACE_BUTTON = "target-caravan-trace";
// Rectangle tuple width index.
const RECT_WIDTH = 2;
// Rectangle tuple height index.
const RECT_HEIGHT = 3;
// Compact layout gap between the target and other HUD elements.
const COMPACT_GAP = 4;
// Compact target's total horizontal reserve beside the player.
const COMPACT_HORIZONTAL_RESERVE = 8;
// Centering divisor.
const CENTER_DIVISOR = 2;
// Native target window's top edge.
const DUEL_HP_HEIGHT = 18;
const TARGET_TOP = 7;
// Compact remove button's right inset.
const REMOVE_RIGHT_INSET = 40;
// Compact remove button's top inset.
const REMOVE_TOP = 7;
// Compact remove button width and height.
const REMOVE_SIZE = 16;
// Gap below the target buff controls for pet buffs.
const PET_BUFF_GAP = 5;
// Target buff cell width and height.
const BUFF_CELL_SIZE = 20;
// Gap after target buffs before compact telemetry.
const TELEMETRY_GAP = 8;
// The later target family must be admitted together.
const LATER_TARGET_LAYOUTS = [
	"iftargetwindow",
	"iftw_player",
	"iftw_commonenemy",
	"iftw_jobplayer",
	"iftw_specialmob",
	"iftw_jobplayer_trijob2"
] as const;

/*
================
hasLaterTargetLayouts
================
*/
function hasLaterTargetLayouts( layouts: V1696HudData["layouts"] ): boolean {
	for ( const name of LATER_TARGET_LAYOUTS ) if ( !layouts[name] ) return false;
	return true;
}

/*
================
TargetOutput
================
*/
type TargetOutput = NonNullable<ReturnType<typeof targetStatus>>;

/*
================
TargetWindowHudDeps
================
*/
export interface TargetWindowHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	hudCopy: ( key: string ) => string;
	skillsOf: ( catalog: readonly SkillMetadata[] | undefined ) => SkillLookup;
	structureRemoveAction: ( target: EntityState ) => number;
	sendGameplay( command: GameplayCommand ): void;
	skin: { v1696(): boolean; };
	v1696: { hud(): V1696HudData | null; };
	// Port-only, custom: how far down a top-center overlay reaches this
	// frame (the PvP queue pill, hud/pvp-duel-hud.ts overlayBottom), 0
	// for none; the target window stands below it.
	topReserve( view: HudView ): number;
}

/*
================
createTargetWindowHud
================
*/
export function createTargetWindowHud( deps: TargetWindowHudDeps ) {
	const { authoredGauge, authoredImage, authoredText, authoredButton, rect, buffViewer } = deps.draw;
	const { hudCopy, skillsOf, structureRemoveAction } = deps;
	let targetGradeIcon = "";
	let previousTargets: Readonly<Record<string, AuthoredLayout>> | null = null;
	let previousLater: V1696HudData["layouts"] | null = null;
	let mergedTargets: Readonly<Record<string, AuthoredLayout>> | null = null;
	/*
	================
	drawShield
	================
	*/
	function drawShield(
		drawFrame: UiAuthoredFrame,
		node: TargetOutput["images"][number]["node"],
		tx: number,
		ty: number,
		protection: ReturnType<typeof shieldGauge>
	) {
		const { quads, full } = drawFrame;
		if ( protection.shield > 0 ) {
			const r = authoredRect( node, tx, ty );
			quads.push(
				...shieldGaugeFill( [
					r[0] + r[RECT_WIDTH] * protection.start,
					r[1],
					r[RECT_WIDTH] * protection.shield,
					r[RECT_HEIGHT]
				], full )
			);
		}
	}

	/*
	================
	drawImage
	================
	*/
	function drawImage(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		image: TargetOutput["images"][number],
		tx: number,
		ty: number
	) {
		const target = view.target!, next = view.next!;
		if (
			image.fraction !== undefined &&
			(target.kind === "monster" || target.kind === "cos" || target.kind === "player" ||
				target.kind === "local-player")
		) {
			const protection = shieldGauge( target, image.fraction, next.simulationTimeMs ?? 0 );
			authoredGauge( drawFrame, "target-hp", target.gid, image.node, tx, ty, protection.health );
			drawShield( drawFrame, image.node, tx, ty, protection );
		} else authoredImage( drawFrame, image.node, tx, ty, undefined, image.fraction );
	}

	/*
	================
	drawPetBuffs
	================
	*/
	function drawPetBuffs(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		tx: number,
		ty: number,
		height: number,
		buffStart: number
	) {
		const { controls, blocks, paths, resources, white } = drawFrame;
		const game = view.game!, target = view.target!, next = view.next!;
		if ( target.kind !== "player" ) return;
		const bottom = controls.slice( buffStart ).reduce(
			( bottom, control ) => Math.max( bottom, control.rect[1] + control.rect[RECT_HEIGHT] + PET_BUFF_GAP ),
			ty + height + 1
		);
		for ( const icon of targetPetBuffs( game, target.gid, next.simulationTimeMs ?? 0 ) ) {
			const r: UiRect = [ tx + icon.x, bottom + icon.y, BUFF_CELL_SIZE, BUFF_CELL_SIZE ];
			paths.push( icon.path );
			if ( resources.has( icon.path ) ) rect( drawFrame, r, white, icon.path, icon.uv );
			controls.push( {
				id: "target-" + icon.id,
				label: icon.label,
				helpText: icon.helpText,
				kind: "region",
				rect: r
			} );
			blocks.push( r );
		}
	}

	/*
	================
	drawBuffs
	================
	*/
	function drawBuffs(
		drawFrame: UiAuthoredFrame,
		view: HudView,
		output: TargetOutput,
		compactOutput: TargetOutput | null,
		tx: number,
		ty: number,
		compactTelemetryTop: number
	): number {
		const { controls } = drawFrame;
		const { game, target, targetBuffState } = view;
		if ( !target ) return compactTelemetryTop;
		// 5814D0 moves GDR_TW_BUFF to (window x, frame bottom + 1).
		if ( game && [ "monster", "cos", "player" ].includes( target.kind ) ) {
			const buffStart = controls.length, nativeBuffLayout = targetBuffViewer();
			const buffLayout = compactOutput ?
				{
					...nativeBuffLayout,
					columns: Math.max( 1, Math.floor( output.width / nativeBuffLayout.pitch ) )
				} :
				nativeBuffLayout;
			buffViewer(
				drawFrame,
				"target-buff:",
				buffViewerIcons(
					buffLayout,
					targetBuffState!,
					target.gid,
					skillsOf( game.skillCatalog )
				),
				tx,
				ty + output.height + 1
			);
			drawPetBuffs( drawFrame, view, tx, ty, output.height, buffStart );
			for ( let i = buffStart; i < controls.length; i++ ) {
				compactTelemetryTop = Math.max(
					compactTelemetryTop,
					controls[i]!.rect[1] + controls[i]!.rect[RECT_HEIGHT] + TELEMETRY_GAP
				);
			}
		}
		return compactTelemetryTop;
	}

	/*
	================
	draw
	================
	*/
	function draw( drawFrame: UiAuthoredFrame, view: HudView ): number {
		const { hudData, game, compact, character, target, pet, next: nextView } = view;
		const next = nextView!;
		const petPanel = hudData?.player.GDR_PMI_PET_MINI_INFO, petLayout = hudData?.windows.ifpetminiinfo;
		const { w, quads, controls, blocks, text } = drawFrame;
		let targetBottom = view.targetBottom, compactTelemetryTop = view.compactTelemetryTop;
		if ( !target || !hudData ) return targetBottom;
		// A companion's spawn carries no max HP: native reads its
		// reference's +0x1B0, and an owned one's HP from its record.
		const record = target.kind === "cos" ?
			game?.cosRecords?.find( r => r.gid === target.gid ) :
			undefined;
		const maxHp = target.maxHp ??
			(target.kind === "cos" ?
				petReference(
					hudData.cosReferences.get( target.refObjId ),
					game?.petTraining?.gid === target.gid ? game.petTraining : undefined,
					target.petResolve,
					next.simulationTimeMs ?? 0,
					record?.level
				)?.maxHp :
				undefined);
		// The local character, selected from its portrait, wears the
		// player layout (5814D0 handles the local CICUser too).
		const shown = target.kind === "local-player" ? { ...target, kind: "player" as const } : target;
		// CIFTargetNPC_SetTargetAndLayout (5823B0) shows the 168x4 gauge for
		// every non-combat COS, grab pets included.
		// Port-only, not native (v1.696 interface, #5118): use the later
		// target layouts only when every required layout has loaded.
		const later = !compact && deps.skin.v1696() ? deps.v1696.hud() : null;
		const laterLayouts = later?.layouts;
		const useLater = !!laterLayouts && !fortressTargetKind( shown ) && hasLaterTargetLayouts( laterLayouts );
		if ( useLater && laterLayouts && (previousTargets !== hudData.targets || previousLater !== laterLayouts) ) {
			previousTargets = hudData.targets;
			previousLater = laterLayouts;
			mergedTargets = { ...hudData.targets, ...laterLayouts };
		}
		const hp = game?.vitals.find( v => v.gid === target.gid )?.hp ?? record?.hp,
			nativeOutput = targetStatus(
				useLater ? mergedTargets! : hudData.targets,
				maxHp === target.maxHp ? shown : { ...shown, maxHp },
				game?.progression?.level ?? character?.level ?? 1,
				hp,
				hudCopy,
				value => text.run( value ).width,
				targetGradeIcon,
				useLater
			);
		const playerRect = hudData.root.GDR_PLAYER_MINI_INFO!.rect;
		const compactOutput = compact && nativeOutput ?
			compactTargetStatus(
				nativeOutput,
				shown.kind,
				w - playerRect[0] - playerRect[RECT_WIDTH] - COMPACT_HORIZONTAL_RESERVE
			) :
			null;
		const output = compactOutput ?? nativeOutput;
		if ( !output ) return targetBottom;
		targetGradeIcon = output.gradeIcon;
		// A narrow target shares the player's row; neither bitmap font is shrunk.
		const tx = compactOutput ?
			w - output.width - COMPACT_GAP :
			Math.trunc( (w - output.width) / CENTER_DIVISOR );
		let ty = compact && !compactOutput && tx < playerRect[0] + playerRect[RECT_WIDTH] + COMPACT_GAP ?
			playerRect[1] + playerRect[RECT_HEIGHT] + COMPACT_GAP :
			Math.max( TARGET_TOP, deps.topReserve( view ) );
		if ( compact && pet && petPanel && petLayout ) {
			const petRect = authoredRect( petPanel, playerRect[0], playerRect[1] );
			if (
				tx < petRect[0] + petRect[RECT_WIDTH] + COMPACT_GAP &&
				tx + output.width + COMPACT_GAP > petRect[0] &&
				ty < petRect[1] + petRect[RECT_HEIGHT] + COMPACT_GAP &&
				ty + output.height + COMPACT_GAP > petRect[1]
			) ty = petRect[1] + petRect[RECT_HEIGHT] + COMPACT_GAP;
		}
		const watched = game?.pvpDuel?.watching && target.kind === "player" ?
			game.pvpDuel.match?.fighters.find( f => f.name === target.name ) :
			undefined;
		if ( watched?.maxHp && watched.hp !== undefined ) {
			const box: UiRect = [ tx, ty, output.width, DUEL_HP_HEIGHT ];
			quads.push(
				...text.quads( "HP  " + watched.hp + " / " + watched.maxHp, box, box, [ 0.65, 1, 0.75, 1 ], {
					hAlign: 1,
					vAlign: 1
				} )
			);
			ty += DUEL_HP_HEIGHT;
		}
		compactTelemetryTop = ty + output.height + COMPACT_GAP;
		targetBottom = Math.max( targetBottom, compactTelemetryTop );
		blocks.push( [ tx, ty, output.width, output.height ] );
		if ( compactOutput ) {
			controls.push( {
				id: "target-info",
				kind: "region",
				label: compactOutput.helpText,
				helpText: compactOutput.helpText,
				rect: [ tx, ty, output.width, output.height ]
			} );
		}
		for ( const image of output.images ) drawImage( drawFrame, view, image, tx, ty );
		for ( const row of output.texts ) {
			if ( !compactOutput ) authoredText( drawFrame, row.node, tx, ty, row.value );
			else {
				const box = authoredClientRect( row.node, tx, ty );
				quads.push( ...text.quads( row.value, box, box, row.node.color, {
					fontIndex: row.node.fontIndex,
					hAlign: row.node.hAlign,
					vAlign: row.node.vAlign,
					overflow: "ellipsis"
				} ) );
			}
		}
		authoredButton( drawFrame, output.close, tx, ty, "clear-target", "Clear target" );
		if ( output.remove && structureRemoveAction( target ) ) {
			// The compact layout keeps the delete glyph left of its close.
			const remove = compactOutput ?
				{
					...output.remove,
					rect: [ output.width - REMOVE_RIGHT_INSET, REMOVE_TOP, REMOVE_SIZE, REMOVE_SIZE ] as UiRect
				} :
				output.remove;
			authoredButton( drawFrame, remove, tx, ty, "target-structure-remove", "Remove structure" );
		}
		compactTelemetryTop = drawBuffs( drawFrame, view, output, compactOutput, tx, ty, compactTelemetryTop );
		targetBottom = Math.max( targetBottom, compactTelemetryTop );
		if ( jobWarCaravan( target ) && target.appearanceState?.[0] !== 2 ) {
			const x = tx + Math.trunc( (output.width - TRACE_WIDTH) / CENTER_DIVISOR );
			deps.draw.button( drawFrame, TRACE_BUTTON, "Trace caravan", x, targetBottom, TRACE_WIDTH );
			targetBottom += TRACE_ROW;
			compactTelemetryTop = targetBottom;
		}
		view.compactTelemetryTop = compactTelemetryTop;
		return targetBottom;
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( id === "clear-target" ) deps.sendGameplay( { kind: "release-target" } );
		else if ( id === TRACE_BUTTON ) deps.sendGameplay( { kind: "action-command", id: TRACE_ACTION_ID } );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	return { draw, activate };
}
