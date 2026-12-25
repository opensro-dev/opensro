/*
===========================================================================

fortress-dungeon-hud.ts - the fortress manager's cave window state

Port-only, not native (#5880): the stock client's manager window has no
cave row, so this window is the port's own, wearing the arena family's
msgbox2 dress (hud/fortress-dungeon-view.ts). The manager's cave row
sends the 0x71E1 query (0x1D) and shows the window at once; the 0xB1E1
answers fill it, a creation (0x1E) stands the cave up in place, and an
entry (0x1F) closes it - the transfer's own frames carry the player in.

===========================================================================
*/
import type { FortressState } from "@/engine/foundation/gameplay/fortress";
import { fortressDungeonNotice } from "@/engine/foundation/gameplay/fortress-dungeon-notice";
import {
	FORTRESS_DUNGEON_CREATE,
	FORTRESS_DUNGEON_ENTER,
	FORTRESS_DUNGEON_QUERY
} from "@/engine/foundation/gameplay/fortress-services";

// Keep the window conclusive even when only the system notice knows the reason.
const QUERY_DECLINED = "UIIT_PORT_FORTRESS_DUNGEON_ERR_QUERY";

/*
================
FortressDungeonContext

The query's answer: how many caves the fortress created today, whether
one stands now, how many players are inside it, and whether this caller
re-enters free (they already paid for the standing opening).
================
*/
export interface FortressDungeonContext {
	readonly creations: number;
	readonly open: boolean;
	readonly inside: number;
	readonly free: boolean;
}

/*
================
createFortressDungeonHud

A window belongs to the manager it was opened at; changing target or
ending the conversation closes it, like the tax window beside it
(fortress-tax-hud.ts).
================
*/
export function createFortressDungeonHud() {
	let npc: number | null = null, fortress = 0, seen = 0, open = false;
	let context: FortressDungeonContext | null = null, refusal: string | null = null;
	return {
		/*
		================
		request

		The query is in flight; the window shows empty until it answers.
		================
		*/
		request( gid: number, id: number, sequence: number ) {
			npc = gid;
			fortress = id;
			seen = sequence;
			open = true;
			context = null;
			refusal = null;
		},
		/*
		================
		observe

		Folds each new 0xB1E1 answer for the cave doors. A refused query
		keeps its line to replace the waiting one (#6794); a refused
		creation or entry leaves the standing as it is. A creation stands
		the cave up and counts the day's creation; an entry ends the
		window.
		================
		*/
		observe( state: FortressState | undefined, target: number | undefined, talking: boolean ) {
			if ( !open ) return;
			if ( target !== npc || !talking ) {
				this.close();
				return;
			}
			const service = state?.service;
			if ( !service || state?.serviceSequence === seen ) return;
			seen = state?.serviceSequence ?? 0;
			if ( service.action === FORTRESS_DUNGEON_QUERY && service.result !== 1 ) {
				context = null;
				refusal = fortressDungeonNotice( service )?.key ?? QUERY_DECLINED;
				return;
			}
			if ( service.result !== 1 ) return;
			if ( service.action === FORTRESS_DUNGEON_QUERY ) {
				refusal = null;
				context = {
					creations: service.creations ?? 0,
					open: service.dungeonOpen ?? false,
					inside: service.inside ?? 0,
					free: service.freeAdmission ?? false
				};
			} else if ( service.action === FORTRESS_DUNGEON_CREATE && context && service.created ) {
				context = { ...context, creations: context.creations + 1, open: true, inside: 0 };
			} else if ( service.action === FORTRESS_DUNGEON_ENTER ) {
				this.close();
			}
		},
		/*
		================
		npc
		================
		*/
		npc(): number | null {
			return open ? npc : null;
		},
		/*
		================
		fortress
		================
		*/
		fortress() {
			return fortress;
		},
		/*
		================
		context
		================
		*/
		context() {
			return context;
		},
		/*
		================
		refusal

		The line a refused query answered with, while the window has no
		standing to show; null otherwise.
		================
		*/
		refusal() {
			return refusal;
		},
		/*
		================
		viewState

		What the window's drawer reads, in one call: the standing, the
		refusal line and whether this caller's Create button arms.
		================
		*/
		viewState( canCreate: boolean ) {
			return { context, canCreate, refusal };
		},
		/*
		================
		close
		================
		*/
		close() {
			npc = null;
			open = false;
			context = null;
			refusal = null;
		}
	};
}
