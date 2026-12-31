/*
===========================================================================

fellow-loadout-hud.ts - the Fellow loadout window's and evolution chooser's
state and clicks

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT and
SRO_FELLOW_EVOLUTION, #4797). The worker owns the loadout snapshot the
server sends (foundation/gameplay/fellow-loadout.ts); this owns what the
player does with it before anything is sent: whether the window is open,
the gear or readied tab, the selected position and the bag page, and the
evolution potion waiting on its destination. Both windows are modal.
fellow-loadout-window.ts draws them; ui.ts only routes to this file.

===========================================================================
*/

import type { CosRecord, GameplayCommand, GameplayState, InventoryItem } from "@/engine/contracts/gameplay";
import type { UiControl, UiEvent } from "@/engine/contracts/ui";
import {
	fellowEvolutionChoices,
	fellowEvolutionRefusal,
	isFellowEvolutionPotion
} from "@/engine/foundation/gameplay/fellow-evolution";
import {
	FELLOW_GEAR_SLOTS,
	FELLOW_OP_EQUIP,
	FELLOW_OP_FORGET,
	FELLOW_OP_QUERY,
	FELLOW_OP_READY,
	FELLOW_OP_TOGGLE,
	FELLOW_OP_UNEQUIP,
	FELLOW_OP_WITHDRAW_SP,
	FELLOW_REMOVAL_RONDO,
	type FellowLoadout
} from "@/engine/foundation/gameplay/fellow-loadout";

export const FELLOW_LOADOUT_PREFIX = "fellow-loadout:";
export const FELLOW_EVOLUTION_PREFIX = "fellow-evolution:";
// The window's actions, after the prefix.
export const FELLOW_ACTION = {
	open: "open",
	close: "close",
	gear: "gear",
	skills: "skills",
	prev: "prev",
	next: "next",
	remove: "remove",
	toggle: "toggle",
	withdraw: "sp",
	position: "position-",
	bag: "bag-",
	cancel: "cancel"
} as const;

/*
================
FellowWindowState

What the window shows: the readied tab or the gear tab, the selected
position and the bag page (clamped by the drawer to the pages it has).
================
*/
export interface FellowWindowState {
	readonly skills: boolean;
	readonly position: number;
	readonly page: number;
}

/*
================
FellowEvolutionPick

The potion and pet the chooser waits on, pinned by slot, codename and
reference so a bag change under it cancels the request.
================
*/
export interface FellowEvolutionPick {
	readonly potionSlot: number;
	readonly petSlot: number;
	readonly potionCode: string;
	readonly petRef: number;
}

type FellowSend = ( command: GameplayCommand ) => void;
type ItemUse = Extract<GameplayCommand, { kind: "item-use"; }>;
type GameView = GameplayState | null | undefined;

/*
================
shownLoadout

The loadout the window shows, or null: the snapshot must name the Fellow
the player has summoned, so a dismissed or swapped pet closes it.
================
*/
export function shownLoadout( game: GameView ): FellowLoadout | null {
	const loadout = game?.fellowLoadout;
	if ( !loadout ) return null;
	const pet = game.cosRecords?.find( row => row.gid === loadout.gid && row.refObjId === loadout.ref );
	return pet ? loadout : null;
}

/*
================
queryCommand
================
*/
function queryCommand( gid: number ): GameplayCommand {
	return { kind: "fellow-loadout", gid, operation: FELLOW_OP_QUERY, position: 0, slot: 0 };
}

/*
================
changeOperation

The server's operation for a window action (fellow_loadout.go): a bag
row equips or readies, Remove unequips or forgets, and the two buttons
under the bag toggle a readied skill or withdraw the stored skill EXP.
================
*/
function changeOperation( action: string, skills: boolean ): number {
	if ( action === FELLOW_ACTION.toggle ) return FELLOW_OP_TOGGLE;
	if ( action === FELLOW_ACTION.withdraw ) return FELLOW_OP_WITHDRAW_SP;
	if ( action === FELLOW_ACTION.remove ) return skills ? FELLOW_OP_FORGET : FELLOW_OP_UNEQUIP;
	return skills ? FELLOW_OP_READY : FELLOW_OP_EQUIP;
}

/*
================
changeSlot

The bag slot a change names: the clicked row, or the Removal Rondo the
forget consumes (0 when the bag holds none; the server refuses it).
================
*/
function changeSlot( action: string, game: GameplayState ): number {
	if ( action.startsWith( FELLOW_ACTION.bag ) ) return Number( action.slice( FELLOW_ACTION.bag.length ) );
	return game.inventory.find( item => item.codename === FELLOW_REMOVAL_RONDO )?.slot ?? 0;
}

/*
================
createFellowLoadoutHud
================
*/
export function createFellowLoadoutHud() {
	let askedRef = 0, open = false, skills = false, position = 0, page = 0;
	let evolution: FellowEvolutionPick | null = null;

	/*
	================
	windowState

	The window's state while it is shown, else null.
	================
	*/
	function windowState( game: GameView ): FellowWindowState | null {
		return open && shownLoadout( game ) ? { skills, position, page } : null;
	}

	/*
	================
	activate

	One click on a fellow-* control. false when id is not this window's;
	otherwise the click is taken and send carries any request it makes.
	================
	*/
	function activate( id: string, game: GameView, send: FellowSend ): boolean {
		if ( id.startsWith( FELLOW_EVOLUTION_PREFIX ) ) {
			chooseEvolution( id.slice( FELLOW_EVOLUTION_PREFIX.length ), game, send );
			return true;
		}
		if ( !id.startsWith( FELLOW_LOADOUT_PREFIX ) ) return false;
		windowAction( id.slice( FELLOW_LOADOUT_PREFIX.length ), game, send );
		return true;
	}

	/*
	================
	openWindow
	================
	*/
	function openWindow( game: GameView, send: FellowSend ) {
		open = true;
		skills = false;
		page = position = 0;
		const loadout = shownLoadout( game );
		if ( loadout ) send( queryCommand( loadout.gid ) );
	}

	/*
	================
	selectPosition

	A position control's index, kept only inside the tab's slots.
	================
	*/
	function selectPosition( value: string ) {
		const index = Number( value );
		if ( !Number.isInteger( index ) || index < 0 || index >= FELLOW_GEAR_SLOTS ) return;
		position = index;
		page = 0;
	}

	/*
	================
	windowAction
	================
	*/
	function windowAction( action: string, game: GameView, send: FellowSend ) {
		const loadout = shownLoadout( game );
		if ( action === FELLOW_ACTION.close ) open = false;
		else if ( action === FELLOW_ACTION.open ) openWindow( game, send );
		else if ( action === FELLOW_ACTION.gear || action === FELLOW_ACTION.skills ) {
			skills = action === FELLOW_ACTION.skills;
			page = position = 0;
		} else if ( action === FELLOW_ACTION.prev ) page = Math.max( 0, page - 1 );
		else if ( action === FELLOW_ACTION.next ) page++;
		else if ( action.startsWith( FELLOW_ACTION.position ) ) {
			selectPosition( action.slice( FELLOW_ACTION.position.length ) );
		} else if ( loadout && game && !game.inventoryPending ) {
			send( {
				kind: "fellow-loadout",
				gid: loadout.gid,
				operation: changeOperation( action, skills ),
				position,
				slot: changeSlot( action, game )
			} );
		}
	}

	/*
	================
	chooseEvolution

	The chooser's answer: a destination sends the potion's use with its
	choice, if the potion and pet still sit where they were picked.
	================
	*/
	function chooseEvolution( answer: string, game: GameView, send: FellowSend ) {
		const pending = evolution;
		evolution = null;
		if ( !pending || answer === FELLOW_ACTION.cancel ) return;
		const choice = Number( answer ), bag = game?.inventory ?? [];
		if ( !Number.isInteger( choice ) || fellowEvolutionChoices( pending.potionCode )[choice] === undefined ) return;
		const potion = bag.find( row => row.slot === pending.potionSlot );
		const pet = bag.find( row => row.slot === pending.petSlot );
		if ( potion?.codename !== pending.potionCode || pet?.refObjId !== pending.petRef ) return;
		send( {
			kind: "item-use",
			slot: pending.potionSlot,
			summonerSlot: pending.petSlot,
			fellowEvolutionChoice: choice
		} );
	}

	return {
		windowState,
		activate,
		/*
		================
		evolution
		================
		*/
		evolution(): FellowEvolutionPick | null {
			return evolution;
		},
		/*
		================
		modal
		================
		*/
		modal( game: GameView ): boolean {
			return evolution !== null || windowState( game ) !== null;
		},
		/*
		================
		clampPage

		The drawer's bag page, clamped to the pages the bag now has (a
		change can shorten it under the player).
		================
		*/
		clampPage( pages: number ): number {
			page = Math.max( 0, Math.min( page, pages - 1 ) );
			return page;
		},
		/*
		================
		syncPet

		The summoned attack pet changed: a new Fellow's loadout is asked
		for once, while the shard runs the loadout (the entry names it).
		================
		*/
		syncPet( pet: CosRecord | undefined, game: GameView, send: FellowSend ) {
			if ( !pet || !game?.fellowLoadoutRule ) {
				askedRef = 0;
				open = false;
				return;
			}
			if ( askedRef === pet.refObjId ) return;
			askedRef = pet.refObjId;
			open = false;
			send( queryCommand( pet.gid ) );
		},
		/*
		================
		holdEvolution

		An evolution potion's use on a pet waits for its destination: the
		chooser opens, or refuse is told why it cannot. false for every
		other command, which the caller sends as it is.
		================
		*/
		holdEvolution( command: GameplayCommand, game: GameView, refuse: ( key: string ) => void ): boolean {
			if ( command.kind !== "item-use" ) return false;
			const use: ItemUse = command;
			if ( use.summonerSlot === undefined || use.fellowEvolutionChoice !== undefined ) return false;
			const potion = game?.inventory.find( row => row.slot === use.slot );
			if ( !potion || !isFellowEvolutionPotion( potion.typeFlags ) ) return false;
			const pet = game?.inventory.find( row => row.slot === use.summonerSlot );
			const refusal = fellowEvolutionRefusal( potion, pet );
			if ( refusal !== null ) {
				refuse( refusal );
				return true;
			}
			// The refusal covers both; the guard only narrows the types.
			if ( !pet || !potion.codename ) return true;
			evolution = {
				potionSlot: potion.slot,
				petSlot: pet.slot,
				potionCode: potion.codename,
				petRef: pet.refObjId
			};
			return true;
		},
		/*
		================
		skipsUseConfirm

		The armed target cursor's source skips the bag's use question: the
		evolution chooser is its confirmation.
		================
		*/
		skipsUseConfirm( source: InventoryItem | null ): boolean {
			return source !== null && isFellowEvolutionPotion( source.typeFlags );
		},
		/*
		================
		input

		The modal windows take every event but hover: Escape closes the top
		one, and a click reaches only their own enabled controls. true when
		the event was taken.
		================
		*/
		input( event: UiEvent, controls: readonly UiControl[], game: GameView, send: FellowSend ): boolean {
			if ( evolution === null && windowState( game ) === null ) return false;
			const prefix = evolution !== null ? FELLOW_EVOLUTION_PREFIX : FELLOW_LOADOUT_PREFIX;
			const escape = prefix + (evolution !== null ? FELLOW_ACTION.cancel : FELLOW_ACTION.close);
			if ( event.kind === "key" && event.code === "Escape" ) activate( escape, game, send );
			if (
				event.kind === "activate" && event.id.startsWith( prefix ) &&
				controls.some( control => control.id === event.id && !control.disabled )
			) activate( event.id, game, send );
			return event.kind !== "hover";
		}
	};
}

export type FellowLoadoutHud = ReturnType<typeof createFellowLoadoutHud>;
