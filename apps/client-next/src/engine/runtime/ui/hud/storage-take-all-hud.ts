/*
===========================================================================

storage-take-all-hud.ts - the Withdraw All / Deposit All title-bar buttons
of an open warehouse (personal or guild)

Port-only, custom (gated on the server's SRO_STORAGE_TAKE_ALL). v1.150 has
no such buttons: the whole bag or the whole warehouse is dragged by hand,
one item at a time. This draws the two 16x16 buttons beside a warehouse
window's own sort button, pixel-matched to it and to the native D (Sort)
and X (Close) buttons the way pet-bag-hud.ts's title buttons are, and
owns their one click each: start the run named by storage-take-all-run.ts,
by way of the gameplay worker. The active button stops its run,
so a click never starts a second one. Deposit All into the guild
warehouse asks first: it moves the whole bag into shared custody.

===========================================================================
*/
import { storageRow } from "@/engine/foundation/gameplay/storage-transfer";
import { nativeImage, nativeImageState } from "@/engine/foundation/assets/native-image-path";
import type { GameplayCommand, GameplayState, InventorySortContainer } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { AuthoredArtPaint, UiAuthoredFrame, UiFrame } from "../frame/frame-contract";

// Port-only, not native (SRO_INVENTORY_SORT): the target
// window's dark "D" button (16x16, the close button's size) in its three
// faces, drawn this far left of a container window's close button, on its
// row.
const INVENTORY_SORT_FACES = [
	nativeImage( "Media/interface/ifcommon/com_d_windowclose.ddj" ),
	nativeImageState( "Media/interface/ifcommon/com_d_windowclose.ddj", "_focus" ),
	nativeImageState( "Media/interface/ifcommon/com_d_windowclose.ddj", "_press" )
] as const;
const INVENTORY_SORT_SIZE = 16, INVENTORY_SORT_CLOSE_GAP = 2;
// Each window's sort control is this prefix plus its container.
export const INVENTORY_SORT_ID = "inventory-sort:";

export const STORAGE_WITHDRAW_ALL_ID = "storage-withdraw-all";
export const STORAGE_DEPOSIT_ALL_ID = "storage-deposit-all";
// The guild deposit question's controls.
export const STORAGE_GUILD_DEPOSIT_YES_ID = "storage-guild-deposit-yes";
export const STORAGE_GUILD_DEPOSIT_NO_ID = "storage-guild-deposit-no";
// The equipment slots before the bag, until the server states them (as the
// worker's run reads them).
const DEFAULT_EQUIPMENT_SLOTS = 13;
// The input an open question takes from the windows under it.
const MODAL_BLOCKS: readonly string[] = [
	"key",
	"activate",
	"double-activate",
	"right-activate",
	"scroll",
	"drag",
	"drag-end",
	"edit"
];

export type StorageTakeAllSend = Extract<GameplayCommand, { kind: "storage-take-all"; }>;

/*
================
StorageTakeAllPrompt

The guild deposit question as a message box, in the shape the companion
bag's questions have (pet-bag-hud.ts modalPrompt), so ui.ts draws both
with one call. The question itself never sets title, lineKeys or single.
================
*/
export interface StorageTakeAllPrompt {
	readonly titleKey: string;
	readonly title?: string;
	readonly lineKeys?: readonly string[];
	readonly lines: readonly string[];
	readonly yes: string;
	readonly no: string;
	readonly single?: "cancel";
}

const BUTTON_SIZE = 16;
const BUTTON_STEP = 18; // 16px button + 2px gap, matching inventorySortButton.

type Color = UiQuad["color"];
interface ButtonPalette {
	readonly light: Color;
	readonly dark: Color;
	readonly mid: Color;
	readonly fill: Color;
	readonly shadow: Color;
	readonly glyph: Color;
}

// The bevel D (Sort) and X (Close) share; the fill tints apart so the two
// buttons read apart from each other and from Sort at a glance.
const BEVEL = { light: [ 0.969, 0.937, 0.741, 1 ], dark: [ 0.098, 0.063, 0.031, 1 ] } as const;
const WITHDRAW_NORMAL: ButtonPalette = {
	...BEVEL,
	mid: [ 0.18, 0.28, 0.42, 1 ],
	fill: [ 0.28, 0.42, 0.58, 1 ],
	shadow: [ 0.1, 0.17, 0.29, 1 ],
	glyph: BEVEL.light
};
const WITHDRAW_HOVER: ButtonPalette = {
	light: [ 1, 1, 0.94, 1 ],
	dark: [ 0.16, 0.12, 0.05, 1 ],
	mid: [ 0.26, 0.4, 0.58, 1 ],
	fill: [ 0.38, 0.56, 0.74, 1 ],
	shadow: [ 0.14, 0.24, 0.38, 1 ],
	glyph: [ 1, 1, 0.94, 1 ]
};
const DEPOSIT_NORMAL: ButtonPalette = {
	...BEVEL,
	mid: [ 0.22, 0.34, 0.14, 1 ],
	fill: [ 0.36, 0.5, 0.22, 1 ],
	shadow: [ 0.13, 0.21, 0.08, 1 ],
	glyph: BEVEL.light
};
const DEPOSIT_HOVER: ButtonPalette = {
	light: [ 1, 1, 0.94, 1 ],
	dark: [ 0.16, 0.12, 0.05, 1 ],
	mid: [ 0.32, 0.46, 0.2, 1 ],
	fill: [ 0.48, 0.64, 0.3, 1 ],
	shadow: [ 0.18, 0.28, 0.12, 1 ],
	glyph: [ 1, 1, 0.94, 1 ]
};
const PALETTE_PRESS: ButtonPalette = {
	light: [ 0.451, 0.388, 0.161, 1 ],
	dark: [ 0.063, 0.031, 0.031, 1 ],
	mid: [ 0.26, 0.19, 0.08, 1 ],
	fill: [ 0.38, 0.31, 0.16, 1 ],
	shadow: [ 0.16, 0.11, 0.04, 1 ],
	glyph: [ 0.78, 0.72, 0.5, 1 ]
};
const PALETTE_DISABLED: ButtonPalette = {
	light: [ 0.72, 0.68, 0.52, 1 ],
	dark: [ 0.098, 0.063, 0.031, 1 ],
	mid: [ 0.34, 0.26, 0.12, 1 ],
	fill: [ 0.44, 0.37, 0.22, 1 ],
	shadow: [ 0.22, 0.15, 0.06, 1 ],
	glyph: [ 0.72, 0.68, 0.52, 1 ]
};

// Pixel-art strokes in local 16x16 button coords (matching D's x=4..11,
// y=4..10): a stem with two flared feet, pointed down for Withdraw
// (items come down into the bag) and up for Deposit (items go up into
// the warehouse).
const GLYPH_DOWN: readonly UiRect[] = [ [ 7, 3, 2, 5 ], [ 5, 8, 2, 2 ], [ 9, 8, 2, 2 ] ];
const GLYPH_UP: readonly UiRect[] = [ [ 7, 8, 2, 5 ], [ 5, 6, 2, 2 ], [ 9, 6, 2, 2 ] ];

interface ButtonPart {
	readonly rect: UiRect;
	readonly color: Color;
}

/*
================
buttonParts

The outer 16x16 frame (dark base, bright top/left bevel, mid inner rim,
tinted fill) plus its glyph, in the palette the button's state picks.
================
*/
function buttonParts( bx: number, by: number, glyph: readonly UiRect[], p: ButtonPalette ): readonly ButtonPart[] {
	const parts: ButtonPart[] = [
		{ rect: [ bx, by, 16, 16 ], color: p.dark },
		{ rect: [ bx + 1, by, 14, 1 ], color: p.light },
		{ rect: [ bx, by + 1, 1, 14 ], color: p.light },
		{ rect: [ bx + 1, by + 1, 14, 14 ], color: p.shadow },
		{ rect: [ bx + 2, by + 2, 12, 12 ], color: p.light },
		{ rect: [ bx + 2, by + 2, 11, 11 ], color: p.mid },
		{ rect: [ bx + 3, by + 3, 10, 10 ], color: p.fill }
	];
	for ( const [gx, gy, gw, gh] of glyph ) parts.push( { rect: [ bx + gx, by + gy + 1, gw, gh ], color: p.shadow } );
	for ( const [gx, gy, gw, gh] of glyph ) parts.push( { rect: [ bx + gx, by + gy, gw, gh ], color: p.glyph } );
	return parts;
}

const FULL_UV: UiRect = [ 0, 0, 1, 1 ];

/*
================
drawStorageTakeAllButtons

Draws Withdraw All (slotIndex 2, left of the sort button) and Deposit
All (slotIndex 3) directly into the UI frame, when the published rule
is on. The opposite direction is disabled while moving items.
================
*/
export function drawStorageTakeAllButtons(
	frame: UiFrame,
	spec: {
		readonly px: number;
		readonly py: number;
		readonly rootWidth: number;
		readonly game: GameplayState | null | undefined;
		readonly hover: string | null;
		readonly pressed: string | null;
	}
) {
	const { px, py, rootWidth, game, hover, pressed } = spec;
	const closeX = px + rootWidth - 26, closeY = py + 10;
	if ( !game?.storageTakeAll ) return;
	const running = game.storageTakingAll;
	const emit = (
		id: string,
		label: string,
		slotIndex: number,
		glyph: readonly UiRect[],
		normal: ButtonPalette,
		hoverPalette: ButtonPalette,
		active: boolean,
		disabled: boolean
	) => {
		const bx = closeX - slotIndex * BUTTON_STEP, by = closeY;
		const p = disabled ? PALETTE_DISABLED : active || (pressed === id && hover === id) ?
			PALETTE_PRESS :
			hover === id ?
			hoverPalette :
			normal;
		const rect: UiRect = [ bx, by, BUTTON_SIZE, BUTTON_SIZE ];
		for ( const part of buttonParts( bx, by, glyph, p ) ) {
			frame.quads.push( { rect: part.rect, color: part.color, texture: "", uv: FULL_UV, clip: frame.full } );
		}
		frame.blocks.push( rect );
		frame.controls.push( { id, label, helpText: label, rect, kind: "button", disabled } );
	};
	emit(
		STORAGE_WITHDRAW_ALL_ID,
		running === "withdraw" ? "Stop Withdraw" : "Withdraw All",
		2,
		GLYPH_DOWN,
		WITHDRAW_NORMAL,
		WITHDRAW_HOVER,
		running === "withdraw",
		running !== undefined && running !== "withdraw"
	);
	emit(
		STORAGE_DEPOSIT_ALL_ID,
		running === "deposit" ? "Stop Deposit" : "Deposit All",
		3,
		GLYPH_UP,
		DEPOSIT_NORMAL,
		DEPOSIT_HOVER,
		running === "deposit",
		running !== undefined && running !== "deposit"
	);
}

/*
================

storageOffer
Count empty slots conservatively. The worker can also fill compatible stacks.
================
*/
function storageOffer( game: GameplayState | null | undefined, direction: StorageTakeAllSend["direction"] ) {
	if (
		!game?.storageTakeAll || game.storage?.phase !== "open" || game.storageTakingAll || game.inventorySorting ||
		game.inventoryPending || game.petBagAction
	) return null;
	const room = game.storage, first = game.equipmentSlotCount ?? DEFAULT_EQUIPMENT_SLOTS;
	const end = game.inventorySlotCount ?? 0;
	const bag = game.inventory.filter( row => row.slot >= first && row.slot < end );
	const deposit = direction === "deposit";
	const source = deposit ? bag : room.items;
	if ( !source.length ) return null;
	const space = Math.max( 0, deposit ? room.capacity - room.items.length : end - first - bag.length );
	const plan = { npc: room.npc, guild: !!room.guild, rows: source.map( storageRow ) };
	const command: StorageTakeAllSend = { kind: "storage-take-all", direction, plan };
	const count = source.length;
	const shared = deposit && plan.guild;
	const guild = shared ? game.social?.guild?.name : undefined;
	const lines = [ (deposit ? "Deposit " : "Withdraw ") + count + (count === 1 ? " item stack?" : " item stacks?") ];
	if ( shared ) lines.push( (guild || "Guild") + " members can take them." );
	if ( space < count ) lines.push( "Free slots: " + space + ". Move what fits?" );
	return { command, lines };
}

type Offer = NonNullable<ReturnType<typeof storageOffer>>;

/*
================
createStorageTakeAllHud
Expire the prompt on warehouse, contents, permission or capacity changes.
================
*/
export function createStorageTakeAllHud() {
	let asked: Offer | null = null;
	let expired = false;

	// --- Recheck the exact plan before accepting confirmation. ---
	function current( game: GameplayState | null | undefined ) {
		if ( !asked ) return null;
		const offer = storageOffer( game, asked.command.direction );
		if ( JSON.stringify( offer ) === JSON.stringify( asked ) ) return asked;
		expired = true;
		return null;
	}

	return {
		// --- A second click stops after the in-flight request. ---
		click(
			id: string,
			game: GameplayState | null | undefined,
			sendGameplay: ( command: StorageTakeAllSend ) => void
		): boolean {
			if ( id !== STORAGE_WITHDRAW_ALL_ID && id !== STORAGE_DEPOSIT_ALL_ID ) return false;
			const direction = id === STORAGE_WITHDRAW_ALL_ID ? "withdraw" : "deposit";
			if ( game?.storageTakingAll === direction ) {
				sendGameplay( { kind: "storage-take-all", direction, plan: null } );
				return true;
			}
			const offer = storageOffer( game, direction );
			if ( !offer ) return true;
			expired = false;
			if ( offer.lines.length > 1 ) asked = offer;
			else sendGameplay( offer.command );
			return true;
		},

		// --- Reuse the game's normal confirmation box. ---
		modalPrompt( game: GameplayState | null | undefined ): StorageTakeAllPrompt | null {
			if ( !asked ) return null;
			const plan = asked.command.plan;
			if (
				game?.storage?.phase !== "open" || plan?.npc !== game.storage.npc ||
				plan?.guild !== !!game.storage.guild
			) {
				asked = null;
				return null;
			}
			const offer = asked;
			return {
				titleKey: "UIIT_STT_CONFIRM_BOX",
				lines: expired ? [ "Items or space changed.", "Nothing moved. Please try again." ] : offer.lines,
				...(expired ? { single: "cancel" as const } : {}),
				yes: STORAGE_GUILD_DEPOSIT_YES_ID,
				no: STORAGE_GUILD_DEPOSIT_NO_ID
			};
		},

		// --- Consume input only while the matching question is open. ---
		modalInput(
			event: { readonly kind: string; readonly code?: string; readonly id?: string | null; },
			composing: boolean,
			game: GameplayState | null | undefined,
			sendGameplay: ( command: StorageTakeAllSend ) => void
		): boolean {
			if ( !asked || !MODAL_BLOCKS.includes( event.kind ) ) return false;

			const key = event.kind === "key" ? event.code : undefined,
				clicked = event.kind === "activate" ? event.id : undefined;
			const yes = key === "Enter" && !composing || clicked === STORAGE_GUILD_DEPOSIT_YES_ID;
			if ( key === "Escape" || clicked === STORAGE_GUILD_DEPOSIT_NO_ID || (expired && yes) ) {
				asked = null;
				return true;
			}
			if ( !yes ) return true;
			const offer = current( game );
			if ( !offer ) return true;
			asked = null;
			sendGameplay( offer.command );
			return true;
		}
	};
}

/*
================
drawContainerSort

The shared sort control stays disabled during bulk transfers.
================
*/
export function drawContainerSort(
	frame: UiAuthoredFrame,
	draw: Pick<AuthoredArtPaint, "image">,
	game: GameplayState | null | undefined,
	container: InventorySortContainer,
	closeX: number,
	closeY: number
) {
	const { hover, pressed, paths, controls, blocks, resources } = frame;
	if ( !game?.inventorySort ) return;
	const id = INVENTORY_SORT_ID + container,
		running = game?.inventorySorting,
		sorting = running === container,
		face = INVENTORY_SORT_FACES[sorting || (pressed === id && hover === id) ? 2 : hover === id ? 1 : 0],
		r: UiRect = [
			closeX - INVENTORY_SORT_CLOSE_GAP - INVENTORY_SORT_SIZE,
			closeY,
			INVENTORY_SORT_SIZE,
			INVENTORY_SORT_SIZE
		];
	paths.push( ...INVENTORY_SORT_FACES );
	const drawn = resources.has( face ) ? face : INVENTORY_SORT_FACES[0];
	if ( resources.has( drawn ) ) draw.image( frame, { r, path: drawn } );
	blocks.push( r );
	controls.push( {
		id,
		label: "Sort",
		helpText: "Sort",
		rect: r,
		kind: "button",
		disabled: running !== undefined || game.storageTakingAll !== undefined
	} );
}
