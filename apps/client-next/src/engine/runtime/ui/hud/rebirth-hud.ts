/*
===========================================================================

rebirth-hud.ts - when the death box is up

The box that offers a dead player the ways to stand up (CIFMessageBox kind
3), on the original's timing. LIFE=dead (0x3122) only arms CICharactor timer
0xE (client 777BFE). The death state begins when the fatal impact lands, or
at zero HP with no fatal pending (the vitals' deathState, client 77A33A);
entering it arms CICPlayer timer 0xF, the box 3000 ms later (client 864AE0).
Both edges come from snapshots, so a frame that only moves the camera brings
the deadline nearer without reading them.

===========================================================================
*/
import type { UiView } from "@/engine/contracts/ui";
import { pvpDuelLiveMatch } from "@/engine/foundation/gameplay/pvp-duel";
import { fortressReviveNotice } from "@/engine/foundation/ui/fortress-revive";

// Timer 0xE: a death that never reaches the death state counts as one after this long.
const LIFE_WAIT_MS = 5000;
// Timer 0xF: from the death state to the box.
const BOX_WAIT_MS = 3000;
// The appearance state of a dead entity (0x3122).
const DEAD = 2;
// Survival Arena: its region and its two world definitions.
const ARENA_REGION = 25580;
const ARENA_WORLDS: readonly number[] = [ 30, 31 ];
const WORLD_DEFINITION_MASK = 0xffff;
// Above this level the second button only waits for a rescue (client 697215).
const STAND_MAX_LEVEL = 10;

type Seen = Pick<UiView, "session" | "gameplay" | "entities">;

/*
================
standsByItself

Port-only: a survival death and a ranked duel's fallen stand up without the box.
================
*/
function standsByItself( gameplay: UiView["gameplay"] ) {
	const definition = (gameplay?.fortress?.worldId ?? 0) & WORLD_DEFINITION_MASK;
	return gameplay?.pose?.regionId === ARENA_REGION && ARENA_WORLDS.includes( definition ) ||
		!!pvpDuelLiveMatch( gameplay?.pvpDuel, Date.now() );
}

/*
================
standsWhereItFell

Whether the second button offers to stand up on the spot.
================
*/
export function standsWhereItFell( level: number | undefined ) {
	return level !== undefined && level <= STAND_MAX_LEVEL;
}

/*
================
createRebirthHud
================
*/
export function createRebirthHud() {
	let seen: Seen | null = null;
	// The dead local player's gid, or 0.
	let fallen = 0;
	let lifeAt = 0;
	let stateAt: number | null = null;
	let due = false;
	let dismissed = false;
	let requested = false;

	/*
	================
	observe

	Reads a new snapshot. Reports whether somebody else is the dead one now,
	and what a death in a fortress war announces.
	================
	*/
	function observe( next: UiView, now: number ) {
		const phase = next.session?.phase, local = next.gameplay?.localGid;
		const world = phase === "world" || (phase === "disconnected" || phase === "reconnecting") && !!local;
		const isDead = ( entity: UiView["entities"][number] ) =>
			entity.gid === local && entity.appearanceState?.[0] === DEAD;
		const dead = world && next.entities.find( isDead )?.gid || 0;
		const turned = dead !== fallen;
		if ( turned ) {
			fallen = dead;
			dismissed = false;
			requested = false;
			lifeAt = now;
		}
		const entered = world && !!next.gameplay?.vitals?.find( v => v.gid === local )?.deathState;
		const first = entered && stateAt === null;
		if ( !entered ) stateAt = null;
		else stateAt ??= now;
		// 864AD0 state 1: a death during the fortress war shows the revive count.
		return { turned, notice: first ? fortressReviveNotice( next.gameplay?.fortress ) : undefined };
	}

	return {
		/*
		================
		step

		Follows the world. changed asks for a redraw.
		================
		*/
		step( next: UiView, now: number ) {
			const news = !seen || seen.session !== next.session || seen.gameplay !== next.gameplay ||
				seen.entities !== next.entities;
			seen = { session: next.session, gameplay: next.gameplay, entities: next.entities };
			const { turned, notice } = news ? observe( next, now ) : { turned: false, notice: undefined };
			const waited = now >= Math.min( stateAt ?? Infinity, lifeAt + LIFE_WAIT_MS ) + BOX_WAIT_MS;
			const was = due;
			due = !!fallen && (requested || waited) && !standsByItself( next.gameplay );
			return { changed: turned || due !== was, turned, notice };
		},
		/*
		================
		request

		6B3E90 and corpse selection reach 6813E0: a dead player who selects
		themselves gets the box at once, and an open one stays. Reports
		whether it opens.
		================
		*/
		request( gid: number, view: UiView | null | undefined ) {
			if ( !gid || view?.session?.phase !== "world" || gid !== fallen || gid !== view.gameplay?.localGid ) {
				return false;
			}
			if ( due && !dismissed ) return false;
			requested = true;
			dismissed = false;
			return true;
		},
		/*
		================
		retire

		Closes the box and stops its timer, until the player asks for it.
		================
		*/
		retire() {
			dismissed = true;
			requested = false;
		},
		/*
		================
		choose

		The command a button sends, or null for the one that only waits for a
		rescue: that closes the box.
		================
		*/
		choose( id: string, level: number | undefined ) {
			if ( id === "rebirth-point" ) return { kind: "rebirth", choice: 1 } as const;
			if ( !standsWhereItFell( level ) ) {
				dismissed = true;
				return null;
			}
			return { kind: "rebirth", choice: 2 } as const;
		},
		/*
		================
		visible
		================
		*/
		visible() {
			return due && !dismissed;
		}
	};
}
