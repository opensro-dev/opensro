/*
===========================================================================

tooltip-target.ts - resolve item and action help through its owning container

Mall inventory borrows the ordinary inventory rows. A reference ID alone never
identifies an instance; slot and container ownership determine the tooltip.
The exchange table, the Magic Pang bag/card/prizes and the fortress forge
list bind item slots the same way (CIFSlot_SetBoundItem 56D190), so their
hovers resolve through the same owners (BUG-084).

===========================================================================
*/
import { avatarSocket } from "@/engine/foundation/gameplay/avatar-socket";
import { JOB_GEAR_CONTROL } from "@/engine/foundation/gameplay/job-gear";
import type { GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { ActionSlot } from "./action-layout";
import { CRAFT_SLOT } from "./craft-list";
import { quickSlotItemSlot } from "../gameplay/quickslots";
import { ACTION_FORTRESS_RETURN } from "../gameplay/fortress-return";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

// Resolve the owning container, not an arbitrary item with the same reference.
// Shop instances are supplied by the authoritative offer/buyback projection.
// gachaCard is the one slot whose item the UI (not the worker) tracks: the
// card a player has placed on the Magic Pang card slot but not yet played.
/*
================
tooltipItems
================
*/
export function tooltipItems(
	id: string,
	game: GameplayState,
	cosGid: number,
	gachaCard?: InventoryItem
): readonly InventoryItem[] {
	let item: InventoryItem | undefined;
	if ( id.startsWith( "arena-chest-item:" ) ) {
		return game.arenaChest?.items.filter( row => row.slot === Number( id.slice( 17 ) ) ) ?? [];
	}
	if ( id.startsWith( "market-item:" ) ) return marketTooltipItems( id.slice( 12 ), game );
	if ( id.startsWith( "slot:" ) ) item = game.inventory.find( row => row.slot === Number( id.slice( 5 ) ) );
	else if ( id.startsWith( "market-sell-slot:" ) ) {
		// Port-only (#3529): the market's sell grid is the bag.
		item = game.inventory.find( row => row.slot === Number( id.slice( 17 ) ) );
	} else if ( id.startsWith( "item-mall-slot:" ) ) {
		item = game.inventory.find( row => row.slot === Number( id.slice( "item-mall-slot:".length ) ) );
	} else if ( id.startsWith( "avatar:" ) ) {
		item = game.avatarInventory?.find( row => avatarSocket( row.typeFlags ) === Number( id.slice( 7 ) ) );
	} else if ( id.startsWith( JOB_GEAR_CONTROL ) ) {
		item = game.jobGear?.find( row => row.slot === Number( id.slice( JOB_GEAR_CONTROL.length ) ) );
	} else if ( id.startsWith( "cos-player:" ) ) {
		item = game.inventory.find( row => row.slot === Number( id.slice( 11 ) ) );
	} else if ( id.startsWith( "alchemy-slot:" ) || id.startsWith( CRAFT_SLOT ) ) {
		item = game.inventory.find( row => row.slot === Number( id.slice( id.indexOf( ":" ) + 1 ) ) );
	} else if ( id.startsWith( "storage-slot:" ) ) {
		// CIFStorageRoom binds each room item to its slot (5B10A0, 5B17F0
		// CIFSlot_SetBoundItem) as the bag does, so it shows the same help.
		item = game.storage?.items.find( row => row.slot === Number( id.slice( 13 ) ) );
	} else if ( id.startsWith( "cos-slot:" ) ) {
		item = game.cosRecords?.find( row => row.gid === cosGid )?.inventory?.find( row =>
			row.slot === Number( id.slice( 9 ) )
		);
	} else if ( id.startsWith( "pet-gear:" ) ) {
		// Port-only: a wolf's worn gear (pet-training.ts).
		item = game.petTraining?.gid === cosGid ?
			game.petTraining.gear[Number( id.slice( 9 ) )] ?? undefined :
			undefined;
	} else if ( id.startsWith( "exchange-my:" ) ) {
		// The exchange table's two sides are bound-item slots natively
		// (CIFExchange, 6B20A0/6B2DA0), as the bag's are.
		item = game.exchange?.own.find( row => row.slot === Number( id.slice( 12 ) ) )?.item;
	} else if ( id.startsWith( "exchange-their:" ) ) {
		item = game.exchange?.theirs.find( row => row.slot === Number( id.slice( 15 ) ) )?.item;
	} else if ( id.startsWith( "gacha-bag:" ) ) {
		// The Magic Pang window's own bag grid (CIFGhaCha_BindInventorySlotEntry):
		// ordinary bag rows under another window's slot ids.
		item = game.inventory.find( row => row.slot === Number( id.slice( 10 ) ) );
	} else if ( id === "gacha-card" ) {
		item = gachaCard;
	} else if ( id.startsWith( "gacha-prize:" ) ) {
		// CIFGhaCha_LoadNpcPrizeEntries binds each prize record to its slot.
		item = game.gacha?.prizes?.find( row => row.entry === Number( id.slice( 12 ) ) )?.item;
	} else if ( id.startsWith( "fortress-production-item:" ) ) {
		// CIFFortressMakeItemWndSlot_SetItem binds the forge row's record.
		item = game.fortressForge?.find( row => row.refObjId === Number( id.slice( 25 ) ) )?.item;
	} else if ( id.startsWith( "shop-offer:" ) ) return game.shop?.offers[Number( id.slice( 11 ) )]?.items ?? [];
	else if ( id.startsWith( "shop-buyback:" ) ) item = game.shop?.buyback?.[Number( id.slice( 13 ) )]?.item;
	else if ( id.startsWith( "stall-slot:" ) ) {
		item = game.stall?.offers.find( row => row.slot === Number( id.slice( "stall-slot:".length ) ) )?.item;
	} else if ( id.startsWith( "stall-net-item:" ) ) {
		// The result row's CIFSlotWithHelp (ifstallnetworkslot 12) owns the
		// help, so the tooltip sits beside the icon, not past the whole row.
		item = game.stall?.network.rows[Number( id.slice( "stall-net-item:".length ) )]?.item;
	} else if ( id.startsWith( "notice-item:" ) ) {
		// Port-only: the item a chat-log notice names (notice-links.ts).
		const sequence = parseInt( id.slice( "notice-item:".length ), 10 );
		item = game.chat?.lines.find( line => line.sequence === sequence )?.notice?.item;
	} else if ( id.startsWith( "chat-item:" ) ) {
		// Port-only: the item a player line links, chat-item:<sequence>:<index>
		// with a wrapped part after (chat-item-links.ts).
		const [, sequence, index] = id.split( ":" ).map( Number );
		item = game.chat?.lines.find( line => line.sequence === sequence )?.links?.[index!];
	} else if ( id.startsWith( "hotbar:" ) ) {
		const binding = game.quickSlots?.find( row => row.slot === Number( id.slice( 7 ) ) );
		if ( binding && (binding.kind === 0x46 || binding.kind === 0x47) ) {
			item = game.inventory.find( row => row.slot === quickSlotItemSlot( binding ) );
		}
	}
	return item ? [ item ] : [];
}

/*
================
tooltipActionId

The action an "action:<id>" control or a hotbar action binding names.
================
*/
function tooltipActionId( id: string, game: GameplayState ): number | undefined {
	if ( id.startsWith( "action:" ) ) return Number( id.slice( 7 ) );
	if ( !id.startsWith( "hotbar:" ) ) return undefined;
	const binding = game.quickSlots?.find( row => row.slot === Number( id.slice( 7 ) ) );
	return binding?.kind === 0x4a ? binding.payload & 0xffffff : undefined;
}

// 58BBC0 / 573B70 replace the sit/run action help together with its icon
// as movement mode changes.
/*
================
actionTooltipKey
================
*/
export function actionTooltipKey(
	id: string,
	game: GameplayState,
	actions: readonly ActionSlot[],
	movementMode: number | undefined
): string | undefined {
	const actionId = tooltipActionId( id, game );
	if ( actionId === 1000 ) return movementMode === 4 ? "UIIT_CTL_STAND" : "UIIT_CTL_SIT";
	if ( actionId === 1001 ) return movementMode === 2 ? "UIIT_CTL_RUN" : "UIIT_CTL_WALK";
	return actions.find( row => row.id === actionId )?.name;
}

/*
================
fortressPortalTooltipLine

The second help line of the "Return to fortress" action (1015) while its
portal cooldown runs: "<UIIT_STT_ITEM_FORMAT_COOLTIME>: <minutes, seconds>"
(client 558A90, CIFSlotWithHelp_FormatFortressPortalTooltip, joins the two
with "%s: %s" under the action's name and redraws every 1000 ms). Without
a cooldown the help is the name alone, so this is undefined.
================
*/
export function fortressPortalTooltipLine(
	id: string,
	game: GameplayState,
	nowMs: number,
	text: ( key: string ) => string
): string | undefined {
	if ( tooltipActionId( id, game ) !== ACTION_FORTRESS_RETURN ) return undefined;
	// The client counts whole seconds down (CIFActionTabPanel +0x390).
	const seconds = Math.ceil( ((game.fortressPortalUntilMs ?? 0) - nowMs) / MS_PER_SECOND );
	if ( seconds <= 0 ) return undefined;
	const remain = text( "UIIT_STT_FORT_PORTALACTION_REMAINTIME" )
		.replace( "%d", String( Math.floor( seconds / SECONDS_PER_MINUTE ) ) )
		.replace( "%d", String( seconds % SECONDS_PER_MINUTE ) );
	return `${text( "UIIT_STT_ITEM_FORMAT_COOLTIME" )}: ${remain}`;
}

/*
================
marketTooltipItems

Port-only, not native (SRO_CONSIGNMENT, #3529): a market row's item,
from the list that drew it - "browse:<listing>", "mine:<listing>",
"in:<offer>", "out:<offer>" or "dialog:<listing>" (the open box's
listing, which is a browse row).
================
*/
function marketTooltipItems( key: string, game: GameplayState ): readonly InventoryItem[] {
	const [list, raw] = key.split( ":" ), id = Number( raw ), market = game.market;
	const item = list === "browse" || list === "dialog" ?
		market?.browse?.rows.find( row => row.id === id )?.item :
		list === "mine" ?
		market?.mine?.listings.find( row => row.id === id )?.item :
		list === "in" ?
		market?.mine?.offersIn.find( offer => offer.id === id )?.item :
		list === "out" ?
		market?.mine?.offersOut.find( offer => offer.id === id )?.item :
		undefined;
	return item ? [ item ] : [];
}
