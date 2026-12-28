/*
===========================================================================

pet-window.ts - draws the pet window

CIFCOS (ginterface GDR_COS_WND, resinfo ifcos.txt): the frame, three tabs
and the open one's page. A pickup or transport pet has the information, bag
and settings pages; an attack pet the server trains has gear and skills in
the place of the last two. The window also opens beside a shop. ui.ts keeps
the chosen pet, tab, page and settings draft and takes the clicks.

===========================================================================
*/
import type { CosRecord, GameplayState, PetTraining } from "@/engine/contracts/gameplay";
import type { AuthoredControl, AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { COS_CLASS_PICKUP, cosClass, cosHasInventory } from "@/engine/foundation/ui/cos-command";
import { panelCloseId } from "@/engine/foundation/ui/panels";
import type { UiRect } from "@/engine/contracts/ui";
import type { MessageBoxPaint, UiAuthoredFrame } from "../frame/frame-contract";
import { drawFellowOpenButton } from "./fellow-loadout-window";
import type { HudItemSlotContext } from "./hud-view";
import { drawPetBagPage, type PetBagPaint, type PetBagView } from "./pet-bag-page";
import { drawPetGearPage } from "./pet-gear-page";
import { drawPetInfoPage, type PetInfoPaint, type PetInfoView } from "./pet-info-page";
import { drawPetSetupPage } from "./pet-setup-page";
import { drawPetSkillPage } from "./pet-skill-page";
import { drawContainerSort } from "./storage-take-all-hud";

const PANEL = "COS inventory";
export const PET_TAB_INFO = 0;
export const PET_TAB_BAG = 1;
const PET_TAB_SETUP = 2;
// Where it first opens: left of the docked bag, further left beside a shop,
// and at the right edge when a trader loads goods into a transport.
const SCREEN_RIGHT = { alone: 388, trade: 0, shop: 388 + 254 + 16 + 8 } as const;
const WIDTH = 371;
const BOTTOM_OFFSET = 478;
// The close button's place, which the title bar's other buttons start from.
const CLOSE_RIGHT = 26;
const CLOSE_TOP = 10;
const TABS = [
	"UIIT_STT_COSNEWUI_TABMENU_BASICINFO",
	"UIIT_STT_COS_INVENTORY",
	"UIIT_STT_COSNEWUI_TABMENU_TECHNOLOGY"
] as const;
const SKILLS_TAB = "Skills";
const TAB_RECT: UiRect = [ 18, 44, 72, 24 ];
const TAB_PITCH = 78;
// 6A1404: companion tabs have an asymmetric left inset.
const TAB_CLIENT: UiRect = [ 3, 6, 6, 0 ];
const PAGE_LEFT = 12;
const PAGE_TOP = 66;
// An attack pet's own pages keep only the settings page's backdrop (the inner
// box 3 and background tile 7) under their controls.
const SETUP_CONTROLS = [ 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 25, 26, 27, 30, 31, 32, 40, 41 ];

type SkillPaint = Parameters<typeof drawPetSkillPage>[1];
type GearPaint = Parameters<typeof drawPetGearPage>[1];
type SetupPaint = Parameters<typeof drawPetSetupPage>[1];

type PetWindowPaint = PetInfoPaint & PetBagPaint & SkillPaint & GearPaint & SetupPaint & MessageBoxPaint & {
	windowOrigin( frame: UiAuthoredFrame, spec: { name: string; initial: UiRect; } ): UiRect;
	nativeFrame(
		frame: UiAuthoredFrame,
		spec: {
			node: AuthoredControl;
			px: number;
			py: number;
			caption: string;
			closeId: ReturnType<typeof panelCloseId>;
		}
	): void;
	nativeTab(
		frame: UiAuthoredFrame,
		spec: {
			id: string;
			caption: string;
			r: UiRect;
			selected: boolean;
			style: { family: string; disabled?: boolean; client?: UiRect; };
		}
	): void;
};

type InfoValues = Pick<PetInfoView, "references" | "entities" | "now" | "nextLevel" | "attack">;
type BagValues = Pick<PetBagView, "bagPage" | "picked" | "blocked" | "selling">;

/*
================
PetWindowView

One frame of the window. place says what it stands beside. training is the
pet's own state when the server trains it, layouts its frame's page and the
three tabs' pages, open whether the window is up on its own account and not
for a shop alone, and titleButtons draws the port's bag buttons.
================
*/
interface PetWindowView {
	readonly root: AuthoredControl;
	readonly layouts: {
		readonly window: AuthoredLayout;
		readonly info: AuthoredLayout;
		readonly bag: AuthoredLayout;
		readonly setup: AuthoredLayout;
	};
	readonly place: keyof typeof SCREEN_RIGHT;
	readonly open: boolean;
	readonly game: GameplayState | null | undefined;
	readonly record: CosRecord | undefined;
	readonly training: PetTraining | undefined;
	readonly tab: number;
	readonly info: InfoValues;
	readonly bag: BagValues;
	readonly draft: number;
	readonly levelButton: AuthoredControl;
	readonly sockets: Readonly<Record<number, string>>;
	readonly quickslotTime: number;
	readonly itemSlots: HudItemSlotContext;
	readonly titleButtons: (( record: CosRecord, closeX: number, closeY: number ) => void) | null;
}

/*
================
petTabsOffered

The tabs the pet's class has (6A1920), in their order.
================
*/
export function petTabsOffered( record: CosRecord | undefined, trained: boolean ): readonly boolean[] {
	return [
		true,
		trained || cosHasInventory( record ),
		trained || cosClass( record?.band ?? 0 ) === COS_CLASS_PICKUP
	];
}

/*
================
drawTabs

A tab is unavailable, not busy, while a trade window is open or when the
pet's class lacks it.
================
*/
function drawTabs( frame: UiAuthoredFrame, draw: PetWindowPaint, view: PetWindowView, px: number, py: number ) {
	const trained = !!view.training, offered = petTabsOffered( view.record, trained );
	for ( const [i, key] of TABS.entries() ) {
		draw.nativeTab( frame, {
			id: "cos-tab:" + i,
			caption: trained && i === PET_TAB_SETUP ? SKILLS_TAB : frame.copy( key ),
			r: [ px + TAB_RECT[0] + i * TAB_PITCH, py + TAB_RECT[1], TAB_RECT[2], TAB_RECT[3] ],
			selected: view.tab === i,
			style: { family: "com_long_tab", client: TAB_CLIENT, disabled: view.place === "trade" || !offered[i] }
		} );
	}
}

/*
================
drawTrainedPage
================
*/
function drawTrainedPage(
	frame: UiAuthoredFrame,
	draw: PetWindowPaint,
	view: PetWindowView,
	at: { ox: number; oy: number; training: PetTraining; busy: boolean; }
) {
	const page = { ...at, level: view.record?.level ?? 0 };
	draw.nativePage( frame, { layout: view.layouts.setup, px: at.ox, py: at.oy, exclude: SETUP_CONTROLS } );
	if ( view.tab === PET_TAB_BAG ) {
		drawPetGearPage( frame, draw, { ...page, sockets: view.sockets, itemSlots: view.itemSlots } );
	} else drawPetSkillPage( frame, draw, { ...page, levelButton: view.levelButton, now: view.quickslotTime } );
}

/*
================
drawPage

Returns the bag page to keep.
================
*/
function drawPage( frame: UiAuthoredFrame, draw: PetWindowPaint, view: PetWindowView, ox: number, oy: number ): number {
	const { layouts, game, record, training, itemSlots, bag } = view, busy = !!game?.inventoryPending;
	const at = { ox, oy, busy }, pet = { ...at, game, record };
	if ( view.tab === PET_TAB_INFO ) {
		drawPetInfoPage( frame, draw, { ...pet, ...view.info, page: layouts.info, training } );
	} else if ( training ) drawTrainedPage( frame, draw, view, { ...at, training } );
	else if ( view.tab === PET_TAB_BAG ) {
		return drawPetBagPage( frame, draw, { ...pet, ...bag, page: layouts.bag, itemSlots } );
	} else {
		draw.nativePage( frame, { layout: layouts.setup, px: ox, py: oy } );
		drawPetSetupPage( frame, draw, {
			...at,
			page: layouts.setup,
			draft: view.draft,
			saved: record?.commandMode ?? 0
		} );
	}
	return bag.bagPage;
}

/*
================
drawPetWindow

Returns the bag page to keep. Beside a shop (trade goods loading into a
transport) the bag keeps its own close identity; closing it ends the trade,
as the shop's does.
================
*/
export function drawPetWindow( frame: UiAuthoredFrame, draw: PetWindowPaint, view: PetWindowView ): number {
	const { root, record, game } = view, [, , width, height] = root.rect;
	const mark = draw.beginWindow( frame );
	const [px, py] = draw.windowOrigin( frame, {
		name: PANEL,
		initial: [
			Math.max( 0, frame.w - WIDTH - SCREEN_RIGHT[view.place] ),
			Math.max( 0, frame.h - BOTTOM_OFFSET ),
			width,
			height
		]
	} );
	draw.nativeFrame( frame, { node: root, px, py, caption: record?.name ?? "", closeId: panelCloseId( PANEL ) } );
	if ( record && view.place !== "trade" && view.tab === PET_TAB_BAG && cosHasInventory( record ) ) {
		const closeX = px + width - CLOSE_RIGHT, closeY = py + CLOSE_TOP;
		drawContainerSort( frame, draw, game, "cos", closeX, closeY );
		if ( cosClass( record.band ) === COS_CLASS_PICKUP ) view.titleButtons?.( record, closeX, closeY );
	}
	draw.nativePage( frame, { layout: view.layouts.window, px, py } );
	drawTabs( frame, draw, view, px, py );
	const bagPage = drawPage( frame, draw, view, px + PAGE_LEFT, py + PAGE_TOP );
	if ( view.open ) drawFellowOpenButton( frame, draw, { game, record, right: px + width, top: py } );
	draw.endWindow( frame, mark, "service:" + PANEL );
	return bagPage;
}
