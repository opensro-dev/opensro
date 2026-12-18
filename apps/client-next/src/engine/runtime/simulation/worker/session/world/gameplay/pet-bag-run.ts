/*
===========================================================================

pet-bag-run.ts - one pick-pet bulk transfer or auto-sell run in progress

Port-only, custom (gated on Experimental petBagActions). Drives one server-authoritative 0x7034 request at
a time from a pick pet's bag:
  - "transfer": moves every transferable item into the player's inventory
    via cosTransfer (merging partial stacks first, then empty slots).
  - "sell": sells every non-sealed item (keeping SoS/SoM/SoSun) to the
    open NPC merchant via cosTrade (MoveTypeCosShopSell).

If the server refuses one specific slot (e.g. an unsellable quest item or
a non-transferable item), that slot is skipped and the run continues with
the remaining items. The run ends when nothing eligible remains, the pet
or shop is gone, the player bag is full, or another inventory command
cancels it.

===========================================================================
*/
import type { CosRecord, InventoryItem, PetBagAction } from "@/engine/contracts/gameplay";
import {
	nextPetAutoSellTarget,
	nextPetTransferMove,
	type PetAutoSellTarget,
	petBagSignature,
	type PetTransferMove
} from "@/engine/foundation/gameplay/pet-bag-actions";

const MOVE_BUDGET_SLACK = 4;

/*
================
PetBagRunFrame
================
*/
export interface PetBagRunFrame {
	readonly record: CosRecord | null;
	readonly petItems: readonly InventoryItem[];
	readonly playerItems: readonly InventoryItem[];
	readonly slots: { readonly capacity: number; readonly equipment: number; };
	readonly caps: ReadonlyMap<number, number>;
	readonly pending: boolean;
	readonly error: string | null;
	readonly locked: boolean;
}

/*
================
PetBagRunStep
================
*/
export interface PetBagRunStep {
	readonly move: PetTransferMove | null;
	readonly sell: PetAutoSellTarget | null;
	readonly ended: boolean;
}

const IDLE: PetBagRunStep = { move: null, sell: null, ended: false } as const;
const ENDED: PetBagRunStep = { move: null, sell: null, ended: true } as const;

/*
================
createPetBagRun
================
*/
export function createPetBagRun() {
	let active: PetBagAction | null = null, gid = 0, sent = false, moves = 0, lastSlot = -1;
	let skipped = new Set<number>(), seen = new Set<string>();

	/*
	================
	stop
	================
	*/
	function stop() {
		active = null;
		gid = 0;
		sent = false;
		moves = 0;
		lastSlot = -1;
		skipped = new Set();
		seen = new Set();
	}

	return {
		start( action: PetBagAction, companionGid: number ) {
			stop();
			active = action;
			gid = companionGid;
		},
		cancel() {
			if ( active === null ) return false;
			stop();
			return true;
		},
		action(): PetBagAction | null {
			return active;
		},
		gid(): number {
			return gid;
		},
		step( frame: PetBagRunFrame ): PetBagRunStep {
			if ( active === null ) return IDLE;
			if ( frame.pending ) return IDLE;
			if ( frame.locked || !frame.record ) {
				stop();
				return ENDED;
			}
			const signature = petBagSignature( frame.petItems );
			if ( sent ) {
				sent = false;
				if ( frame.error !== null || seen.has( signature ) ) {
					if ( lastSlot >= 0 ) skipped.add( lastSlot );
					seen = new Set();
				} else {
					seen.add( signature );
				}
			} else {
				seen.add( signature );
			}
			const budget = Math.max( 1, frame.record.status * 2 + MOVE_BUDGET_SLACK );
			if ( moves >= budget ) {
				stop();
				return ENDED;
			}
			if ( active === "transfer" ) {
				const move = nextPetTransferMove( frame.record, frame.playerItems, frame.slots, frame.caps, skipped );
				if ( !move ) {
					stop();
					return ENDED;
				}
				sent = true;
				lastSlot = move.source;
				moves++;
				return { move, sell: null, ended: false };
			}
			const sell = nextPetAutoSellTarget( frame.petItems, skipped );
			if ( !sell ) {
				stop();
				return ENDED;
			}
			sent = true;
			lastSlot = sell.slot;
			moves++;
			return { move: null, sell, ended: false };
		}
	};
}
