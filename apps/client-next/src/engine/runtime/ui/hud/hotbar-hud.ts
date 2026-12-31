/*
===========================================================================

hotbar-hud.ts - draw shortcut slots, compact tools and the queued skill

===========================================================================
*/
import type { UiRect, UiView } from "@/engine/contracts/ui";
import type { CosCommandContext } from "@/engine/foundation/ui/cos-command";
import { cosCommandIcon, cosCommandLabel } from "@/engine/foundation/ui/cos-command";
import {
	quickSlotCommand,
	quickSlotItemSlot,
	hotbarSlot,
	PET_SKILL_SHORTCUT_BASE
} from "@/engine/foundation/gameplay/quickslots";
import { offeredActions } from "@/engine/foundation/ui/action-layout";
import { petCooldownQuads, petSkillDesign } from "@/engine/foundation/ui/pet-training";
import { petSkillIcon, petSkillIconUV, petSkillStack, petStackQuads } from "@/engine/foundation/ui/pet-skill-icons";
import { skillCooldown } from "@/engine/foundation/gameplay/skill-cooldowns";
import { skillPressFeedback, skillQueueChip } from "@/engine/foundation/ui/skill-press-feedback";
import {
	quickslotCooldownQuads,
	quickslotItemCooldownQuads,
	quickslotTimerPaths
} from "@/engine/foundation/ui/quickslot-cooldown";
import { authoredRect } from "@/engine/foundation/ui/authored-layout";
import type { createIconPaths } from "@/engine/foundation/ui/icon";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import type { HudView } from "./hud-view";
import { ACTIVATION_NONE, ACTIVATION_DIRTY } from "./hud-view";
import type { HudActivation } from "./hud-view";
import type { createHudDraw } from "./hud-draw";
import { child, controlRect } from "./under-menu-bar-v1696";
import {
	resLayoutImagePath,
	resLayoutUvRect,
	type ResLayout,
	type ResLayoutControl
} from "@/engine/foundation/ui/res-layout";

// Native quickslot binding kind for learned skills.
const SKILL_BINDING_KIND = 0x49;
// Native quickslot binding kind for actions and pet skills.
const ACTION_BINDING_KIND = 0x4a;
// Native COS command binding kind, as in cos-command.ts.
const COS_BINDING_KIND = 0x25;
// Native quickslot-page binding kind.
const PAGE_BINDING_KIND = 0x4e;
// Action identifier occupies the low 24 bits of the binding payload.
const ACTION_ID_MASK = 0xffffff;
// Port-only tint for unavailable pet skill icons.
const UNAVAILABLE_PET_ALPHA = 0.35;
// Compact tool-caption vertical inset.
const COMPACT_TOOL_TEXT_Y = 8;
// The native underbar has shortcut cells 0 through 10.
const LAST_HOTBAR_CELL = 10;
// The native shortcut key labels wrap after 10.
const HOTBAR_KEY_COUNT = 10;
// Compact backing inset and dimensions.
const COMPACT_BACKING_INSET = 2;
// Compact backing texture width and height.
const COMPACT_BACKING_SIZE = 40;
// Native underbar backing texture margin.
const BACKING_TEXTURE_MARGIN = 4;
// Compact slot icon inset and native icon size.
const COMPACT_SLOT_INSET = 6;
// Native quickslot icon width and height.
const SLOT_ICON_SIZE = 32;
// Rectangle tuple component for width.
const RECT_WIDTH = 2;
// Rectangle tuple component for height.
const RECT_HEIGHT = 3;
// Shortcut cell 1 carries the queued skill indicator.
const QUEUE_SLOT_INDEX = 1;

// Number of native quickslot pages.
const HOTBAR_PAGE_COUNT = 4;
// What F1-F4 activate: a page by its index.
const PAGE_ID = /^hotbar-page:[0-3]$/;
// Previous page offset in the wraparound cycle.
const HOTBAR_PREVIOUS_OFFSET = 3;
const LATER_FIRST_CELL = 40; // nifundermenubar_title.2dt
const LATER_MOUSE_CELL = 50; // nifundermenubar_title.2dt
const LATER_FIRST_DIGIT = 92; // nifundermenubar_title.2dt
const LATER_MOUSE_DIGIT = 102; // nifundermenubar_title.2dt
// Layout-root origin: laterCells resolves rects relative to it once per
// layout, and the draw adds the frame's real origin back per frame.
const ORIGIN_ZERO: readonly [number, number] = [ 0, 0 ];

/*
================
HotbarHudDeps
================
*/
export interface HotbarHudDeps {
	draw: ReturnType<typeof createHudDraw>;
	localization: { text( symbol: string | undefined, fallback: string ): string; };
	experimental: { state(): { saved: { autoSelect: boolean; }; }; };
	iconPath: ReturnType<typeof createIconPaths>;
	cosCommandContext: () => CosCommandContext;
	hudCopy: ( key: string ) => string;
	resources: UiAuthoredFrame["resources"];
	askPetTrainingState: ( game: UiView["gameplay"] ) => void;
	// Port-only, custom: draws a slot's own key; true when it replaces the art's digit.
	keyMark: ( frame: UiAuthoredFrame, slot: number, r: UiRect ) => boolean;
}

/*
================
LaterCell

One later-bar cell resolved from the under-menu layout: the controls the
draw looks up, their rects relative to the layout root, and the digit's
image path and UV rect. Everything here depends only on the layout, so
it is resolved once per layout (laterCells below), never per frame.
================
*/
interface LaterCell {
	readonly node: ResLayoutControl | undefined;
	readonly cellRect: UiRect | null;
	readonly digitRect: UiRect | null;
	readonly digitPath: string;
	readonly digitUv: readonly [number, number, number, number] | undefined;
}

/*
================
createHotbarHud
================
*/
export function createHotbarHud( deps: HotbarHudDeps ) {
	const timerPaths = quickslotTimerPaths();
	const { rect, image, button, authoredImage, itemEffects, itemCount } = deps.draw;
	let hotbarPage = 0;
	// The layout the cached later cells were resolved from; a republished
	// layout is a new object, so identity alone invalidates the cache.
	let laterCellLayout: ResLayout | null = null, laterCellCache: LaterCell[] = [];
	/*
	================
	appendTexturePaths

	Record demanded textures before the quads are filtered.
	================
	*/
	function appendTexturePaths(
		frame: UiAuthoredFrame,
		rows: readonly import("@/engine/contracts/ui").UiQuad[]
	): void {
		for ( const q of rows ) if ( q.texture ) frame.paths.push( q.texture );
	}
	/*
	================
	drawPetStack

	Paint a trained pet skill's stack badges in their original order.
	================
	*/
	function drawPetStack(
		frame: UiAuthoredFrame,
		view: HudView,
		petDesign: NonNullable<ReturnType<typeof petSkillDesign>>,
		r: UiRect
	): void {
		const state = view.game!.petTraining!;
		const entry = state.skills.find( s => s.id === petDesign.id );
		if ( !entry ) return;
		const badges = petStackQuads( petSkillStack( state, petDesign, entry ), r, frame.full );
		appendTexturePaths( frame, badges );
		frame.quads.push( ...badges.filter( q => !q.texture || deps.resources.has( q.texture ) ) );
	}
	/*
	================
	quickSlotCell
	================
	*/
	function quickSlotCell(
		frame: UiAuthoredFrame,
		view: HudView,
		slot: number,
		r: UiRect,
		label: string,
		options: { locked?: boolean; iconAlpha?: number; } = {}
	) {
		deps.askPetTrainingState( view.game );
		const { game, hudData, quickslotTime } = view;
		const training = view.training!;
		const itemSlots = view.itemSlots!;
		const { localization, experimental, iconPath, cosCommandContext, hudCopy, resources } = deps;
		const { quads, controls, blocks, paths, full } = frame;
		const { locked = false, iconAlpha = 1 } = options;
		const binding = slot >= 51 ?
				view.localQuickslots.find( row => row.slot === slot ) :
				game?.quickSlots?.find( row => row.slot === slot ),
			skill = binding?.kind === SKILL_BINDING_KIND ? training.skill( binding.payload ) : undefined;
		const item = binding ?
			game?.inventory.find( item =>
				item.slot === quickSlotItemSlot( binding.slot >= 51 ? { ...binding, slot: 0 } : binding )
			) :
			undefined;
		const action = binding?.kind === ACTION_BINDING_KIND ?
			offeredActions( hudData?.actions ?? [], experimental.state().saved.autoSelect ).find( a =>
				a.id === (binding.payload & ACTION_ID_MASK)
			) :
			undefined;
		const petDesign = binding?.kind === ACTION_BINDING_KIND && binding.payload > PET_SKILL_SHORTCUT_BASE ?
			petSkillDesign( binding.payload - PET_SKILL_SHORTCUT_BASE ) :
			undefined;
		const petAvailable = !!(petDesign && binding && game &&
			quickSlotCommand( binding, game ));
		// A kind 0x25 binding wears the command bar's own icon and
		// label (cos-command.ts), greyed while the command is off.
		const petCommand = binding?.kind === COS_BINDING_KIND ? binding.payload : undefined,
			petContext = petCommand !== undefined ? cosCommandContext() : undefined,
			petLabel = petCommand !== undefined ? cosCommandLabel( petCommand, petContext! ) : "";
		const name = skill ?
			localization.text( skill.nameSymbol, skill.name ) :
			item ?
			(item.name ?? String( item.refObjId )) + " x" + item.quantity :
			petDesign ?
			petDesign.name :
			petLabel ?
			hudCopy( petLabel ) :
			action ?
			hudCopy( action.name ) :
			binding?.kind === PAGE_BINDING_KIND ?
			"Quickslot page " + (binding.payload + 1) :
			binding ?
			"Unavailable" :
			"Empty";
		controls.push( {
			id: "hotbar:" + slot,
			label: label + ": " + name,
			kind: "button",
			rect: r,
			rightActivate: !!binding,
			draggable: !!binding && !locked
		} );
		blocks.push( r );
		const icon = petDesign ?
			petSkillIcon( petDesign ) :
			petCommand !== undefined ?
			cosCommandIcon( petCommand, petContext! ) :
			iconPath( skill?.icon ?? item?.icon ?? action?.icon );
		// A held press outlines the slot; a denied one shakes and tints it.
		const feedback = skill ? skillPressFeedback( game, skill.id, r, full, quickslotTime ) : undefined;
		if ( icon ) {
			paths.push( icon );
			const ir: UiRect = feedback?.offsetX ? [ r[0] + feedback.offsetX, r[1], r[RECT_WIDTH], r[RECT_HEIGHT] ] : r;
			if ( resources.has( icon ) ) {
				rect(
					frame,
					ir,
					[ 1, 1, 1, petDesign && !petAvailable ? iconAlpha * UNAVAILABLE_PET_ALPHA : iconAlpha ],
					icon,
					petDesign ? petSkillIconUV( petDesign ) : undefined
				);
			}
		}
		const cooldown = skill ?
			// Character and pet timers use the same presentation below.
			skillCooldown( game?.skillCooldowns ?? [], skill, quickslotTime ) :
			null;
		if ( petDesign && petAvailable && game?.petTraining ) {
			const timer = petCooldownQuads( game.petTraining, petDesign.row, quickslotTime, r, full );
			appendTexturePaths( frame, timer );
			quads.push( ...timer.filter( q => !q.texture || resources.has( q.texture ) ) );
		}
		if ( petDesign && petAvailable && game?.petTraining ) {
			drawPetStack( frame, view, petDesign, r );
		}
		if ( skill ) {
			paths.push( ...timerPaths );
			const timer = quickslotCooldownQuads(
				game?.skillCooldowns ?? [],
				skill,
				quickslotTime,
				r,
				full
			);
			quads.push( ...timer.filter( q => resources.has( q.texture ) ) );
			if ( feedback ) quads.push( ...feedback.quads );
		}
		if ( item ) {
			itemEffects( frame, itemSlots, "hotbar:" + slot, item, r );
			paths.push( ...timerPaths );
			quads.push(
				...quickslotItemCooldownQuads(
					game?.itemCooldowns ?? [],
					item,
					quickslotTime,
					r,
					full
				).filter( q => resources.has( q.texture ) )
			);
		}
		itemCount( frame, itemSlots, item, r );
		return deps.keyMark( frame, slot, r );
	}
	/*
	================
	draw
	================
	*/
	function draw( frame: UiAuthoredFrame, view: HudView ): void {
		const { hudData, game, compact, barX, barY, quickslotTime } = view;
		const training = view.training!;
		const { iconPath, resources } = deps;
		const { controls, blocks, quads, paths, full, white } = frame;
		if ( compact ) {
			const tools = [
				[ "hud-menu", "Menu" ],
				[ "toggle-window:System", "Opts" ],
				[ "toggle-window:Guild", "Guild" ],
				[ "item-mall", "Mall" ],
				[ "compact-chat", "Chat" ],
				[ "compact-status", "Log" ],
				[ "compact-extra", "Extra" ],
				[ "compact-map", "Map" ],
				[ "compact-pets", "Pets" ],
				[ "hotbar-prev", "<" ],
				[ "hotbar-next", ">" ]
			];
			tools.forEach( ( [id, caption], index ) => {
				const r = compact.tools[index]!;
				button(
					frame,
					id!,
					caption!,
					r[0],
					r[1] + COMPACT_TOOL_TEXT_Y,
					r[RECT_WIDTH],
					false,
					id === "compact-" + compact.overlay
				);
				controls[controls.length - 1] = { ...controls[controls.length - 1]!, rect: r };
				blocks.push( r );
			} );
		}
		// Port-only, not native (v1.696 interface, #5118): the later layout supplies cell geometry.
		if ( view.underMenuBar ) drawLaterCells( frame, view );
		else {for ( let n = 0; n <= LAST_HOTBAR_CELL; n++ ) {
				const node = hudData?.bar["GDR_TMPQS_" + n];
				if ( !node ) continue;
				if ( compact ) {
					const r = compact.slots[n]!;
					const backing = hudData!.root.GDR_UNDERBAR!;
					image(
						frame,
						[
							r[0] + COMPACT_BACKING_INSET,
							r[1] + COMPACT_BACKING_INSET,
							COMPACT_BACKING_SIZE,
							COMPACT_BACKING_SIZE
						],
						backing.texture,
						white,
						[
							(node.rect[0] - BACKING_TEXTURE_MARGIN) / backing.rect[RECT_WIDTH],
							(node.rect[1] - BACKING_TEXTURE_MARGIN) / backing.rect[RECT_HEIGHT],
							COMPACT_BACKING_SIZE / backing.rect[RECT_WIDTH],
							COMPACT_BACKING_SIZE / backing.rect[RECT_HEIGHT]
						]
					);
					blocks.push( r );
				}
				const marked = quickSlotCell(
					frame,
					view,
					hotbarSlot( hotbarPage, n ),
					compact ?
						[
							compact.slots[n]![0] + COMPACT_SLOT_INSET,
							compact.slots[n]![1] + COMPACT_SLOT_INSET,
							SLOT_ICON_SIZE,
							SLOT_ICON_SIZE
						] :
						authoredRect( node, barX, barY ),
					n === 0 ? "M" : String( n % HOTBAR_KEY_COUNT )
				);
				const number = hudData!.bar["GDR_QS_NUMBER_" + (n === 0 ? "M" : n % HOTBAR_KEY_COUNT)];
				if ( number && !marked ) {
					const r = compact?.slots[n];
					authoredImage(
						frame,
						number,
						r ? r[0] + COMPACT_SLOT_INSET - node.rect[0] : barX,
						r ? r[1] + COMPACT_SLOT_INSET - node.rect[1] : barY
					);
				}
			}}
		// The skill that casts next, over shortcut slot 1 (skill-press-feedback.ts).
		const slotOne = hudData?.bar.GDR_TMPQS_1;
		if ( !slotOne ) return;
		const chip = skillQueueChip(
			game,
			compact ?
				[
					compact.slots[QUEUE_SLOT_INDEX]![0] + COMPACT_SLOT_INSET,
					compact.slots[QUEUE_SLOT_INDEX]![1] + COMPACT_SLOT_INSET,
					SLOT_ICON_SIZE,
					SLOT_ICON_SIZE
				] :
				view.underMenuBar ?
				controlRect(
					view.underMenuBar.layout,
					child( view.underMenuBar.layout, view.underMenuBar.layout.root, LATER_FIRST_CELL )!,
					view.underMenuBar.origin
				) :
				authoredRect( slotOne, barX, barY ),
			full,
			quickslotTime
		);
		const icon = chip ? iconPath( training.skill( game!.skillQueue!.skill )?.icon ) : undefined;
		if ( chip && icon ) {
			paths.push( icon );
			quads.push( ...chip.under );
			if ( resources.has( icon ) ) rect( frame, chip.icon, [ 1, 1, 1, chip.alpha ], icon );
			quads.push( ...chip.over );
		}
	}
	/*
	================
	laterCells

	Resolve the later bar's cells from a layout once. The draw runs every
	frame, and re-walking the layout's children and re-spelling every
	digit's image path per frame was the v1.696 HUD's largest avoidable
	allocation (#5424); the layout object only changes when the resource
	owner republishes it.
	================
	*/
	function laterCells( layout: ResLayout ): LaterCell[] {
		if ( laterCellLayout === layout ) return laterCellCache;
		const cells: LaterCell[] = [];
		for ( let n = 0; n <= LAST_HOTBAR_CELL; n++ ) {
			const node = child(
				layout,
				layout.root,
				n === 0 ? LATER_MOUSE_CELL : LATER_FIRST_CELL + n - 1
			);
			const digit = child(
				layout,
				layout.root,
				n === 0 ? LATER_MOUSE_DIGIT : LATER_FIRST_DIGIT + n - 1
			);
			cells.push( {
				node,
				cellRect: node ? controlRect( layout, node, ORIGIN_ZERO ) : null,
				digitRect: digit ? controlRect( layout, digit, ORIGIN_ZERO ) : null,
				digitPath: digit ? resLayoutImagePath( digit.texture, layout.images ) : "",
				digitUv: digit ? resLayoutUvRect( digit.uv ) ?? undefined : undefined
			} );
		}
		laterCellLayout = layout;
		laterCellCache = cells;
		return cells;
	}
	/*
	================
	drawLaterCells
	================
	*/
	function drawLaterCells( frame: UiAuthoredFrame, view: HudView ) {
		const later = view.underMenuBar!;
		const cells = laterCells( later.layout ), [ox, oy] = later.origin;
		for ( let n = 0; n <= LAST_HOTBAR_CELL; n++ ) {
			const cell = cells[n]!;
			let marked = false;
			if ( cell.node ) {
				const r = cell.cellRect!;
				marked = quickSlotCell(
					frame,
					view,
					hotbarSlot( hotbarPage, n ),
					[ ox + r[0], oy + r[1], r[RECT_WIDTH], r[RECT_HEIGHT] ],
					n === 0 ? "M" : String( n % HOTBAR_KEY_COUNT )
				);
			}
			if ( cell.digitRect && !marked ) {
				const r = cell.digitRect;
				image(
					frame,
					[ ox + r[0], oy + r[1], r[RECT_WIDTH], r[RECT_HEIGHT] ],
					cell.digitPath,
					frame.white,
					cell.digitUv
				);
			}
		}
	}
	/*
	================
	activate
	================
	*/
	function activate( id: string ): HudActivation {
		if ( id === "hotbar-prev" ) hotbarPage = (hotbarPage + HOTBAR_PREVIOUS_OFFSET) % HOTBAR_PAGE_COUNT;
		else if ( id === "hotbar-next" ) hotbarPage = (hotbarPage + 1) % HOTBAR_PAGE_COUNT;
		else if ( PAGE_ID.test( id ) ) hotbarPage = Number( id.slice( id.indexOf( ":" ) + 1 ) );
		else return ACTIVATION_NONE;
		return ACTIVATION_DIRTY;
	}
	/*
	================
	page
	================
	*/
	function page() {
		return hotbarPage;
	}
	/*
	================
	setPage
	================
	*/
	function setPage( value: number ) {
		hotbarPage = value;
	}
	return { draw, quickSlotCell, activate, page, setPage };
}
