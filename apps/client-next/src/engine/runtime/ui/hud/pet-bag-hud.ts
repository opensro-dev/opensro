/*
===========================================================================

pet-bag-hud.ts - COS bag bulk actions: transport Sell All & pick-pet
Transfer All / Auto-Sell UI state, input routing and confirmation prompts

Port-only, custom for pick pets (band 4, gated on Experimental
petBagActions); preserves existing transport Sell All behavior moved
out of ui.ts.

===========================================================================
*/
import type { CosRecord, GameplayCommand, GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import type { UiFrame } from "../frame/frame-contract";
import { cosCargoRows, type SellAllRun, sellAllStep } from "@/engine/foundation/gameplay/cos-trade-info";
import { petAutoSellTargets, PICK_PET_BAND } from "@/engine/foundation/gameplay/pet-bag-actions";
import { COS_CLASS_GUILD, cosClass, cosHasInventory } from "@/engine/foundation/ui/cos-command";

export const PET_BAG_TRANSFER_ID = "pet-bag-transfer";
export const PET_BAG_SELL_ID = "pet-bag-sell";
export const PET_BAG_SELL_SHOP_ID = "pet-shop-sell";
export const PET_BAG_SELL_YES_ID = "pet-bag-sell-yes";
export const PET_BAG_SELL_NO_ID = "pet-bag-sell-no";

const TITLE_BUTTON_SIZE = 16;
const TITLE_BUTTON_STEP = 18; // 16px button + 2px gap, matching inventorySortButton

// Exact 16x16 frame + 2px pixel-art glyph palette sampled directly from
// com_d_windowclose.ddj (D) so T (Transfer) and $ (Sell) match D and X
// pixel-for-pixel in color, bevel, stroke weight and alignment.
type Color = UiQuad["color"];
interface ButtonPalette {
	readonly light: Color;
	readonly dark: Color;
	readonly mid: Color;
	readonly fill: Color;
	readonly shadow: Color;
	readonly glyph: Color;
}
const PALETTE_NORMAL: ButtonPalette = {
	light: [ 0.969, 0.937, 0.741, 1 ],
	dark: [ 0.098, 0.063, 0.031, 1 ],
	mid: [ 0.42, 0.322, 0.129, 1 ],
	fill: [ 0.58, 0.482, 0.29, 1 ],
	shadow: [ 0.29, 0.192, 0.063, 1 ],
	glyph: [ 0.969, 0.937, 0.741, 1 ]
};
const PALETTE_HOVER: ButtonPalette = {
	light: [ 1, 1, 0.9, 1 ],
	dark: [ 0.16, 0.12, 0.05, 1 ],
	mid: [ 0.62, 0.5, 0.24, 1 ],
	fill: [ 0.78, 0.66, 0.4, 1 ],
	shadow: [ 0.36, 0.26, 0.1, 1 ],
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

// Pixel-art strokes in local 16x16 button coords (matching D's x=4..11, y=4..10).
const GLYPH_T: readonly UiRect[] = [
	[ 4, 4, 8, 2 ],
	[ 7, 6, 2, 5 ]
];
const GLYPH_SELL: readonly UiRect[] = [
	[ 7, 3, 2, 9 ],
	[ 4, 4, 8, 1 ],
	[ 4, 5, 2, 2 ],
	[ 4, 7, 8, 1 ],
	[ 10, 8, 2, 2 ],
	[ 4, 10, 8, 1 ]
];

export interface PetTitleButtonPart {
	readonly rect: UiRect;
	readonly color: Color;
}

export interface PetTitleButtonSpec {
	readonly id: string;
	readonly label: string;
	readonly rect: UiRect;
	readonly parts: readonly PetTitleButtonPart[];
	readonly disabled: boolean;
}

/*
================
petTitleButtonSpec

16x16 title-bar button aligned and pixel-matched to the window's native
D (Sort) and X (Close) buttons. slotIndex 1 sits directly left of X;
slotIndex 2 sits left of D, etc.
================
*/
export function petTitleButtonSpec(
	kind: "transfer" | "sell",
	closeX: number,
	closeY: number,
	slotIndex: number,
	disabled: boolean,
	active: boolean,
	hover: string | null,
	pressed: string | null,
	idOverride?: string
): PetTitleButtonSpec {
	const id = idOverride ?? (kind === "transfer" ? PET_BAG_TRANSFER_ID : PET_BAG_SELL_ID);
	const p = disabled ?
		PALETTE_DISABLED :
		active || (pressed === id && hover === id) ?
		PALETTE_PRESS :
		hover === id ?
		PALETTE_HOVER :
		PALETTE_NORMAL;
	const bx = closeX - slotIndex * TITLE_BUTTON_STEP, by = closeY;
	const parts: PetTitleButtonPart[] = [
		// Outer 16x16 frame: dark base, bright top/left bevel, mid inner rim, warm gold fill.
		{ rect: [ bx, by, 16, 16 ], color: p.dark },
		{ rect: [ bx + 1, by, 14, 1 ], color: p.light },
		{ rect: [ bx, by + 1, 1, 14 ], color: p.light },
		{ rect: [ bx + 1, by + 1, 14, 14 ], color: p.shadow },
		{ rect: [ bx + 2, by + 2, 12, 12 ], color: p.light },
		{ rect: [ bx + 2, by + 2, 11, 11 ], color: p.mid },
		{ rect: [ bx + 3, by + 3, 10, 10 ], color: p.fill }
	];
	const strokes = kind === "transfer" ? GLYPH_T : GLYPH_SELL;
	// 1px dark drop shadow directly beneath each glyph stroke, then bright glyph.
	for ( const [gx, gy, gw, gh] of strokes ) {
		parts.push( { rect: [ bx + gx, by + gy + 1, gw, gh ], color: p.shadow } );
	}
	for ( const [gx, gy, gw, gh] of strokes ) {
		parts.push( { rect: [ bx + gx, by + gy, gw, gh ], color: p.glyph } );
	}
	return {
		id,
		label: kind === "transfer" ? "Transfer All" : "Sell Pet Items",
		rect: [ bx, by, TITLE_BUTTON_SIZE, TITLE_BUTTON_SIZE ],
		parts,
		disabled
	};
}

const FULL_UV: UiRect = [ 0, 0, 1, 1 ];

/*
================
drawPetTitleButtons

Draws one or both pick-pet 16x16 title-bar buttons directly into the
UI frame (zero callbacks across the owner boundary).
================
*/
export function drawPetTitleButtons(
	frame: UiFrame,
	spec: {
		readonly closeX: number;
		readonly closeY: number;
		readonly record: CosRecord;
		readonly game: MaybeGameplay;
		readonly hover: string | null;
		readonly pressed: string | null;
		readonly shopOnly?: boolean;
	}
) {
	const { closeX, closeY, record, game, hover, pressed, shopOnly } = spec;
	const emit = ( button: PetTitleButtonSpec ) => {
		for ( const part of button.parts ) {
			frame.quads.push( { rect: part.rect, color: part.color, texture: "", uv: FULL_UV, clip: frame.full } );
		}
		frame.blocks.push( button.rect );
		frame.controls.push( {
			id: button.id,
			label: button.label,
			rect: button.rect,
			kind: "button",
			disabled: button.disabled
		} );
	};
	if ( shopOnly ) {
		emit(
			petTitleButtonSpec(
				"sell",
				closeX,
				closeY,
				1,
				!canSellPetBag( record, game ),
				game?.petBagAction === "sell",
				hover,
				pressed,
				PET_BAG_SELL_SHOP_ID
			)
		);
		return;
	}
	const offset = game?.inventorySort ? 2 : 1;
	emit(
		petTitleButtonSpec(
			"transfer",
			closeX,
			closeY,
			offset,
			!canTransferPetBag( record, game ),
			game?.petBagAction === "transfer",
			hover,
			pressed
		)
	);
	emit(
		petTitleButtonSpec(
			"sell",
			closeX,
			closeY,
			offset + 1,
			!canSellPetBag( record, game ),
			game?.petBagAction === "sell",
			hover,
			pressed
		)
	);
}

type MaybeGameplay = GameplayState | null | undefined;

export interface PetBagInputEvent {
	readonly kind: string;
	readonly code?: string;
	readonly id?: string | null;
}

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

/*
================
activePickPet

The summoned, alive pick pet with an inventory bag (used by the NPC Shop
window's Sell Pet button).
================
*/
export function activePickPet( game: MaybeGameplay ): CosRecord | null {
	return game?.cosRecords?.find( r =>
		r.band === PICK_PET_BAND && !r.dead && r.hp > 0 && !!r.inventory && r.status > 0
	) ?? null;
}

/*
================
standsBesideShop

A living companion of the player's own; hired guards have no window.
================
*/
export function standsBesideShop( record: CosRecord ): boolean {
	return !record.dead && record.hp > 0 && cosClass( record.band ) !== COS_CLASS_GUILD;
}

/*
================
shopOpenForSale
================
*/
export function shopOpenForSale( game: MaybeGameplay ): boolean {
	return !!game?.shop && !game.shop.error && game.shop.npc === game.target;
}

/*
================
petBagBusy
================
*/
export function petBagBusy( game: MaybeGameplay ): boolean {
	return !!game?.inventoryPending || !!game?.inventorySorting || !!game?.petBagAction;
}

/*
================
canTransferPetBag
================
*/
export function canTransferPetBag( record: CosRecord | undefined, game: MaybeGameplay ): boolean {
	if ( !record || record.band !== PICK_PET_BAND || record.dead || record.hp <= 0 || !record.inventory ) return false;
	if ( petBagBusy( game ) ) return false;
	return record.inventory.length > 0;
}

/*
================
petSellableCount
================
*/
export function petSellableCount( record: CosRecord | undefined ): number {
	if ( !record || record.band !== PICK_PET_BAND || !record.inventory ) return 0;
	return petAutoSellTargets( record.inventory ).length;
}

/*
================
canSellPetBag
================
*/
export function canSellPetBag( record: CosRecord | undefined, game: MaybeGameplay ): boolean {
	if ( !record || record.band !== PICK_PET_BAND || record.dead || record.hp <= 0 || !record.inventory ) return false;
	if ( !shopOpenForSale( game ) || petBagBusy( game ) ) return false;
	return petSellableCount( record ) > 0;
}

/*
================
createPetBagHud
================
*/
export function createPetBagHud() {
	let transportPhase: "confirm" | "selling" | null = null, transportGid = 0;
	let transportRun: SellAllRun | null = null;
	// The shop answer the Sell All question replaces: Yes waits until the
	// server's answer (or its failure) moves the count on. Null asks nothing.
	let priceRevision: number | null = null;
	let petSellConfirmGid = 0;
	let besideShopGid = 0;

	return {
		besideShop(): boolean {
			return besideShopGid !== 0;
		},
		openBesideShop( gid: number ) {
			besideShopGid = gid;
		},
		// The pet whose window now opened or closed, or null with none to show.
		toggleBesideShop( game: MaybeGameplay, gid: number ): CosRecord | null {
			const records = game?.cosRecords?.filter( standsBesideShop ) ?? [],
				record = records.find( r => r.gid === gid ) ?? records[0] ?? null;
			besideShopGid = record && besideShopGid !== record.gid ? record.gid : 0;
			return record;
		},
		closeBesideShop() {
			besideShopGid = 0;
		},
		// A transport's trade shop shows its cargo in that place instead.
		activeBesideShopGid( game: MaybeGameplay ): number {
			const stands = !game?.shop?.cosGid &&
				game?.cosRecords?.some( r => r.gid === besideShopGid && standsBesideShop( r ) );
			if ( !stands ) besideShopGid = 0;
			return besideShopGid;
		},
		transportBusy(): boolean {
			return transportPhase !== null;
		},
		// The transport an open Sell All question would empty, once its prices
		// are known, or 0.
		askedCargo(): number {
			return transportPhase === "confirm" && priceRevision === null ? transportGid : 0;
		},
		openTransportSellAll( gid: number ) {
			transportPhase = "confirm";
			transportGid = gid;
			priceRevision = null;
			transportRun = null;
		},
		openPetSellConfirm( gid: number ) {
			petSellConfirmGid = gid;
		},
		closePetSellConfirm() {
			petSellConfirmGid = 0;
		},
		activate(
			id: string,
			cosGid: number,
			game: MaybeGameplay,
			enabled: boolean,
			taxCard = false
		):
			| { readonly kind: "none" | "handled"; }
			| { readonly kind: "transfer"; readonly gid: number; }
			| { readonly kind: "prices"; readonly npc: number; } {
			if ( id === "cos-allsell" ) {
				const shop = game?.shop;
				if ( !shop?.cosGid ) return { kind: "handled" };
				transportPhase = "confirm";
				transportGid = shop.cosGid;
				transportRun = null;
				// Port-only (Experimental tradeTaxCard): the card adds the cargo's
				// quotes up, so in a taxed trade the question asks for fresh ones.
				const asks = taxCard && !!shop.townTaxes?.length && !game?.inventoryPending;
				priceRevision = asks ? game?.shopCompletionRevision ?? 0 : null;
				return asks ? { kind: "prices", npc: shop.npc } : { kind: "handled" };
			}
			if ( !enabled ) return { kind: "none" };
			if ( id === PET_BAG_TRANSFER_ID ) {
				const record = game?.cosRecords?.find( r => r.gid === cosGid );
				if ( canTransferPetBag( record, game ) ) return { kind: "transfer", gid: record!.gid };
				return { kind: "handled" };
			}
			if ( id === PET_BAG_SELL_ID || id === PET_BAG_SELL_SHOP_ID ) {
				const record = id === PET_BAG_SELL_SHOP_ID ?
					activePickPet( game ) :
					game?.cosRecords?.find( r => r.gid === cosGid );
				if ( record && canSellPetBag( record, game ) ) petSellConfirmGid = record.gid;
				return { kind: "handled" };
			}
			return { kind: "none" };
		},
		modalPrefix(): string | null {
			if ( transportPhase !== null ) return "cos-allsell-";
			if ( petSellConfirmGid !== 0 ) return "pet-bag-sell-";
			return null;
		},
		/*
		================
		handleModalInput

		Handles input for whichever COS sell modal is open (caller gates on
		accepts(modalPrefix())).
		================
		*/
		handleModalInput(
			event: PetBagInputEvent,
			composing: boolean
		): { readonly kind: "pass" | "consumed" | "dirty"; } | { readonly kind: "pet-sell"; readonly gid: number; } {
			if ( transportPhase !== null ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && (event.id === "cos-allsell-no" || event.id === "cos-allsell-cancel")
				) {
					transportPhase = null;
					transportRun = null;
					return { kind: "dirty" };
				}
				if (
					transportPhase === "confirm" && priceRevision === null &&
					(event.kind === "key" && event.code === "Enter" && !composing ||
						event.kind === "activate" && event.id === "cos-allsell-yes")
				) {
					transportPhase = "selling";
					transportRun = null;
					return { kind: "dirty" };
				}
				if ( MODAL_BLOCKS.includes( event.kind ) ) return { kind: "consumed" };
			}
			if ( petSellConfirmGid !== 0 ) {
				if (
					event.kind === "key" && event.code === "Escape" ||
					event.kind === "activate" && event.id === PET_BAG_SELL_NO_ID
				) {
					petSellConfirmGid = 0;
					return { kind: "dirty" };
				}
				if (
					event.kind === "key" && event.code === "Enter" && !composing ||
					event.kind === "activate" && event.id === PET_BAG_SELL_YES_ID
				) {
					const gid = petSellConfirmGid;
					petSellConfirmGid = 0;
					return { kind: "pet-sell", gid };
				}
				if ( MODAL_BLOCKS.includes( event.kind ) ) return { kind: "consumed" };
			}
			return { kind: "pass" };
		},
		/*
		================
		stepTransportSellAll
		================
		*/
		stepTransportSellAll(
			game: MaybeGameplay,
			now: number
		): { readonly kind: "idle" | "priced" | "done"; } | {
			readonly kind: "send";
			readonly gid: number;
			readonly slot: number;
			readonly quantity: number;
		} {
			if ( priceRevision !== null && (game?.shopCompletionRevision ?? 0) !== priceRevision ) {
				priceRevision = null;
				return { kind: "priced" };
			}
			if ( transportPhase !== "selling" ) return { kind: "idle" };
			const record = game?.cosRecords?.find( r => r.gid === transportGid );
			const step = !record || game?.shop?.cosGid !== transportGid ?
				{ kind: "done" as const } :
				sellAllStep( transportRun, cosCargoRows( record.inventory ?? [] ), !!game.inventoryPending, now );
			if ( step.kind === "send" ) {
				transportRun = { slot: step.row.slot, quantity: step.row.quantity, sentAt: now };
				return { kind: "send", gid: transportGid, slot: step.row.slot, quantity: step.row.quantity };
			}
			if ( step.kind === "done" ) {
				transportPhase = null;
				transportRun = null;
				return { kind: "done" };
			}
			return { kind: "idle" };
		},
		/*
		================
		modalPrompt

		The message-box spec for whichever COS sell modal is open, or null.
		titleKey/lineKeys are localization symbols when present; otherwise
		title/lines carry plain text directly.
		================
		*/
		modalPrompt( game: MaybeGameplay, enabled: boolean ): {
			readonly titleKey?: string;
			readonly title?: string;
			readonly lineKeys?: readonly string[];
			readonly lines?: readonly string[];
			readonly yes: string;
			readonly no: string;
			readonly yesDisabled?: boolean;
			readonly single?: "cancel";
		} | null {
			if ( transportPhase !== null ) {
				return transportPhase === "confirm" ?
					{
						titleKey: "UIIT_STT_CONFIRM_BOX",
						lineKeys: [ "UIIT_MSG_SPECIALTY_ALLSELL_WINDOW" ],
						yes: "cos-allsell-yes",
						no: "cos-allsell-no",
						yesDisabled: priceRevision !== null
					} :
					{
						titleKey: "UIIT_STT_EVENTGUIDE",
						lineKeys: [ "UIIT_MSG_SPECIALTY_ALLSELL_PROGRESS_WINDOW" ],
						yes: "cos-allsell-yes",
						no: "cos-allsell-cancel",
						single: "cancel"
					};
			}
			if ( petSellConfirmGid !== 0 ) {
				if ( !enabled ) {
					petSellConfirmGid = 0;
					return null;
				}
				const record = game?.cosRecords?.find( r =>
					r.gid === petSellConfirmGid && r.band === PICK_PET_BAND && !r.dead && r.hp > 0 && !!r.inventory
				);
				if ( !record || !shopOpenForSale( game ) ) {
					petSellConfirmGid = 0;
					return null;
				}
				const count = petSellableCount( record );
				if ( count === 0 ) {
					petSellConfirmGid = 0;
					return null;
				}
				const name = record.name || "Pick Pet";
				return {
					titleKey: "UIIT_STT_CONFIRM_BOX",
					lines: [
						`Sell ${count} item${count === 1 ? "" : "s"} from ${name}'s inventory?`,
						"SoS, SoM, and SoSun items will be kept."
					],
					yes: PET_BAG_SELL_YES_ID,
					no: PET_BAG_SELL_NO_ID
				};
			}
			return null;
		}
	};
}

export interface CosBagActionResult {
	readonly command: GameplayCommand;
	readonly clearCosSlot: boolean;
	readonly clearInventorySlot: boolean;
}

/*
================
cosSlotDropCommand

Where an item dragged out of a pet's bag was dropped. An ordinary shop
refuses it with this line (5B6CA0, source window 0x7A); a transport's trade
shop sells it, which the caller asks about first.
================
*/
export function cosSlotDropCommand( gid: number, item: InventoryItem, target: string ): GameplayCommand | null {
	const slot = Number( target.slice( target.indexOf( ":" ) + 1 ) );
	if ( target.startsWith( "shop-" ) ) {
		return { kind: "local-notice", notice: { key: "UIIT_MSG_COSPETERR_CANT_TRADE_SHOP", value: 0 } };
	}
	if ( target.startsWith( "slot:" ) ) {
		return { kind: "cos-transfer", gid, toCos: false, source: item.slot, destination: slot };
	}
	if ( !target.startsWith( "cos-slot:" ) || slot === item.slot ) return null;
	return { kind: "cos-inventory-move", gid, source: item.slot, destination: slot, quantity: item.quantity };
}

/*
================
cosBagActionCommand

Resolves COS bag drop, pickup, and single-slot transfer button activations
into a gameplay command and slot-selection reset flags.
================
*/
export function cosBagActionCommand(
	id: string,
	game: GameplayState,
	entities: readonly { readonly gid: number; readonly kind: string; }[],
	cosGid: number,
	cosSlot: number,
	inventorySlot: number
): CosBagActionResult | null {
	const record = game.cosRecords?.find( r => r.gid === cosGid );
	if ( !record || record.dead || record.hp <= 0 || game.inventoryPending ) return null;
	if ( id === "cos-drop" ) {
		return record.inventory?.some( row => row.slot === cosSlot ) ?
			{
				command: { kind: "cos-drop", gid: record.gid, slot: cosSlot },
				clearCosSlot: true,
				clearInventorySlot: false
			} :
			null;
	}
	if ( id === "cos-pickup" ) {
		return game.target && entities.some( e => e.gid === game.target && e.kind === "ground-item" ) ?
			{
				command: { kind: "cos-pickup", gid: record.gid, target: game.target },
				clearCosSlot: false,
				clearInventorySlot: false
			} :
			null;
	}
	if ( id !== "to-cos" && id !== "from-cos" ) return null;
	if (
		!cosHasInventory( record ) || !record.inventory ||
		game.inventorySlotCount === undefined || game.equipmentSlotCount === undefined
	) return null;
	const toCos = id === "to-cos",
		start = toCos ? 0 : game.equipmentSlotCount,
		end = toCos ? record.status : game.inventorySlotCount,
		source = toCos ? inventorySlot : cosSlot,
		selected = toCos ? cosSlot : inventorySlot;
	// A chosen slot is sent as is; a quick transfer leaves the slot to
	// the worker, which knows the stack limits (cosQuickDestination).
	const destination = selected >= start && selected < end ? selected : undefined;
	if ( !(toCos ? game.inventory : record.inventory).some( row => row.slot === source ) ) return null;
	return {
		command: {
			kind: "cos-transfer",
			gid: record.gid,
			toCos,
			source,
			...(destination === undefined ? {} : { destination })
		},
		clearCosSlot: true,
		clearInventorySlot: true
	};
}
