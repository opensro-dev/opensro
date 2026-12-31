/*
===========================================================================

runtime-world-input.ts - what a click on the 3D scene means

A press on the scene picks what stands under the cursor and turns it into
commands: the race to create on the race screen, the character to select
on the dock, and in the world a corpse, the summon flower's ground point,
an entity (select, attack, talk, pick up) or the ground to walk to. The
worker decides every command; this owner only names them, in the native
press order, and hands a walk the worker will answer to the mover to
predict.

A right-click on another player opens the target menu (port-only, not
native: the v1.696 interface, #5118).

===========================================================================
*/
import { roomAt } from "@/engine/foundation/gameplay/tavern-walk";
import type { GameplayCommand, GameplayState, Pose } from "@/engine/contracts/gameplay";
import type { WorldClickInput } from "@/engine/contracts/input";
import type { GroundPickQuery } from "@/engine/contracts/navigation";
import type { UiEvent } from "@/engine/contracts/ui";
import type { EntityState } from "@/engine/contracts/world";
import { createWorldDoubleClick } from "@/engine/foundation/gameplay/world-double-click";

// appearanceState[0] of a dead body (6989A5 -> 6813E0).
const DEAD_APPEARANCE = 2;
// 85FB20 publishes the attack-flags word; this bit engages. A spawn that
// published none is engaged as before: the default carries the bit.
const ATTACK_FLAG = 0x10;
// The dock shows at most this many characters.
const DOCK_SLOTS = 4;

/*
================
WorldInputPorts

The screens' phases and picks, the presentation's state, the gameplay
command lane (the worker answers a command's input sequence), the
interface's event lane, and the mover's predictions.
================
*/
export type WorldInputPorts = {
	frontendPhase(): string;
	sessionPhase(): string | undefined;
	isRace(): boolean;
	isDock(): boolean;
	pickRace( x: number, y: number ): 0 | 1 | null;
	chooseRace( race: 0 | 1 ): void;
	dockCharacters(): readonly { readonly id: number; readonly name: string; }[];
	pickDockCharacter( x: number, y: number, ids: readonly number[] ): number | null;
	selectCharacter( name: string ): void;
	gameplay(): GameplayState | null | undefined;
	read( gid: number ): EntityState | undefined;
	pickEntity( x: number, y: number, local: number, dead?: boolean ): number | null;
	pickGround( x: number, y: number ): GroundPickQuery | null;
	command( command: GameplayCommand ): number | undefined;
	uiEvent( event: UiEvent ): void;
	drawnPose( gid: number ): Pose | undefined;
	approach( seq: number, entity: EntityState, drawn: Pose, now: number, gateOpen: boolean ): void;
	walk( seq: number, query: GroundPickQuery, drawn: Pose, now: number ): void;
};

/*
================
EntityPress

A press on an entity: who pressed, what the press was, and the double
click's verdict on it.
================
*/
type EntityPress = {
	readonly entity: EntityState;
	readonly game: GameplayState;
	readonly local: EntityState | undefined;
	readonly input: WorldClickInput;
	readonly attackable: boolean;
	readonly attack: boolean;
	readonly now: number;
};

/*
================
attackable

A living monster whose attack flags engage.
================
*/
function attackable( entity: EntityState | null | undefined ): boolean {
	return entity?.kind === "monster" && entity.appearanceState?.[0] !== DEAD_APPEARANCE &&
		((entity.attackFlags ?? ATTACK_FLAG) & ATTACK_FLAG) !== 0;
}

/*
================
createWorldInput
================
*/
export function createWorldInput( ports: WorldInputPorts ) {
	// Deliberate deviation (see world-double-click.ts): a drifted second
	// press on the same monster still attacks. Do not remove.
	const worldDoubleClick = createWorldDoubleClick();
	let lastDockPick = "none";

	/*
	================
	inWorld
	================
	*/
	function inWorld(): boolean {
		return ports.frontendPhase() === "world" && ports.sessionPhase() === "world";
	}

	/*
	================
	approachAfter

	A command the worker may answer with a walk, predicted from the body
	drawn this frame.
	================
	*/
	function approachAfter( seq: number | undefined, press: EntityPress, gateOpen: boolean ) {
		if ( seq === undefined ) return;
		const drawn = ports.drawnPose( press.game.localGid );
		if ( drawn ) ports.approach( seq, press.entity, drawn, press.now, gateOpen );
	}

	/*
	================
	dockPress
	================
	*/
	function dockPress( x: number, y: number ) {
		const rows = ports.dockCharacters();
		const gid = ports.pickDockCharacter( x, y, rows.slice( 0, DOCK_SLOTS ).map( row => row.id ) );
		const row = rows.find( row => row.id === gid );
		lastDockPick = `${x},${y}: ${gid}`;
		if ( row ) ports.selectCharacter( row.name );
	}

	/*
	================
	corpsePress

	6989A5 -> 6813E0: a dead player's own corpse remains clickable;
	selecting it reopens confirmation type 3 without a gameplay packet.
	================
	*/
	function corpsePress( x: number, y: number, localGid: number ) {
		const corpse = ports.pickEntity( x, y, 0, true );
		if ( corpse === localGid ) ports.uiEvent( { kind: "world-select", gid: corpse } );
	}

	/*
	================
	flowerPress

	Port-only, not native: a placing flower takes the left click as its
	ground point, whatever stands under the cursor. It never selects or
	approaches an entity, so the click cannot desync the worker's arm. A
	browser dblclick is ignored; the worker owns double-click suppression
	so an in-flight inventory transaction or a coalesced same-slot re-arm
	cannot wedge this owner. A fortress ground item (siege-tablet.ts) arms
	the same way: its next world click is the ground point (560B1F sets
	the ground targeting mode), never a walk the mover predicts or a select.
	================
	*/
	function flowerPress( x: number, y: number, doubleClick: boolean, siege: boolean ) {
		if ( doubleClick ) return;
		const placing = ports.pickGround( x, y );
		// 51A150: a fortress item's click on no ground refuses and the arm
		// stands; the flower's cancels.
		if ( !placing && siege ) return;
		ports.command( placing ? { kind: "ground-move", query: placing } : { kind: "summon-flower-cancel" } );
	}

	/*
	================
	attackPress

	A double click, or a press the double-click rule promoted: an attack on
	an engageable monster, from the mount when riding.
	================
	*/
	function attackPress( press: EntityPress ) {
		if ( !press.attackable || !press.attack ) return;
		ports.command( { kind: press.local?.mountedOn ? "cos-attack" : "attack", gid: press.entity.gid } );
	}

	/*
	================
	entityPress

	The native press order on an entity (698740).
	================
	*/
	function entityPress( press: EntityPress ) {
		const entity = press.entity, doubleClick = press.input.double ?? false, alt = press.input.alt ?? false;
		// 698924 retains VK_SHIFT; 698BFD gates whisper prefill after selection.
		if ( press.input.shift && !doubleClick && entity.kind === "player" ) {
			ports.uiEvent( { kind: "whisper-target", gid: entity.gid } );
		}
		// 698740 -> 693E50: a press on another player may attack it; the
		// worker decides against the selection this press is about to
		// replace, so this precedes the select (player-attack.ts).
		if ( entity.kind === "player" && !doubleClick ) {
			ports.command( { kind: "player-interact", gid: entity.gid, alt } );
		}
		// 698740 -> 693E50: likewise a fortress structure or guard.
		if ( (entity.kind === "structure" || entity.kind === "npc") && !doubleClick ) {
			ports.command( { kind: "siege-interact", gid: entity.gid, ctrl: press.input.ctrl ?? false } );
		}
		// Native 67AA60 reactivates the shared decal even for the same GID.
		// The targeting owner deduplicates the wire request, not the click.
		// During a pending target request the worker holds the select and
		// only takes a siege manual's previews down, so nothing is predicted.
		if ( entity.kind !== "ground-item" ) {
			const seq = ports.command( { kind: "select", gid: entity.gid, world: true } );
			if ( !press.game.targetPending ) approachAfter( seq, press, press.game.walkPredictable === true );
		}
		// 67CCA0 -> 6935F0: a double click on another player's pet may
		// attack it; the worker applies the pet's admission (player-attack.ts).
		if ( doubleClick && entity.kind === "cos" && entity.appearanceState?.[0] !== DEAD_APPEARANCE ) {
			ports.command( { kind: "cos-interact", gid: entity.gid, alt } );
		}
		if ( doubleClick || press.attack ) {
			attackPress( press );
			return;
		}
		if ( entity.kind !== "ground-item" ) return;
		approachAfter(
			ports.command( { kind: "pickup", gid: entity.gid, world: true } ),
			press,
			press.game.pickupPredictable === true
		);
	}

	/*
	================
	groundPress
	================
	*/
	function groundPress( x: number, y: number, game: GameplayState, now: number ) {
		const query = ports.pickGround( x, y );
		if ( !query || !game.pose ) return;
		const seq = ports.command( { kind: "ground-move", query } );
		const drawn = seq !== undefined ? ports.drawnPose( game.localGid ) : undefined;
		if ( game.boat !== 2 && seq !== undefined && drawn ) ports.walk( seq, query, drawn, now );
	}

	/*
	================
	worldPress

	A press in the world. A dead player's corpse precedes the placement: a
	dead player's arm is already cancelled, and the corpse click keeps its
	native meaning. 698740: SHIFT sets 692680's filter flag, which also
	takes dead players (a corpse to select, or to whisper).
	================
	*/
	function worldPress( x: number, y: number, input: WorldClickInput ) {
		const game = ports.gameplay(), doubleClick = input.double ?? false;
		if ( !inWorld() || !game?.localGid ) return;
		const local = ports.read( game.localGid );
		if ( local?.appearanceState?.[0] === DEAD_APPEARANCE ) {
			corpsePress( x, y, game.localGid );
			return;
		}
		if ( game.summonFlowerPlacement || game.siegeGroundPlacement ) {
			flowerPress( x, y, doubleClick, game.siegeGroundPlacement != null );
			return;
		}
		if ( game.deck || game.boat === 1 && roomAt( game.pose ) ) {
			if ( !doubleClick ) groundPress( x, y, game, performance.now() );
			return;
		}
		const gid = ports.pickEntity( x, y, game.localGid, input.shift ?? false );
		const entity = gid === null ? undefined : ports.read( gid ), now = performance.now();
		const engaged = attackable( entity ) ? entity!.gid : null;
		// A browser dblclick after a promoted pair would attack a second time.
		const attack = doubleClick ? worldDoubleClick.double( engaged, now ) : worldDoubleClick.press( engaged, now );
		if ( entity ) {
			entityPress( { entity, game, local, input, attackable: engaged !== null, attack, now } );
			return;
		}
		if ( !doubleClick ) groundPress( x, y, game, now );
	}

	return {
		/*
		================
		click

		A press on the scene: the race screen's race, the dock's character,
		or the world.
		================
		*/
		inspectFighter( x: number, y: number ) {
			const game = ports.gameplay(), duel = game?.pvpDuel;
			if ( !inWorld() || !game?.localGid || !duel?.watching || !duel.match ) return;
			const gid = ports.pickEntity( x, y, game.localGid, true );
			if ( gid === null || gid === game.localGid ) return;
			const peer = ports.read( gid );
			if ( peer?.kind === "player" && duel.match.fighters.some( f => f.name === peer.name ) ) {
				ports.command( { kind: "select", gid } );
			}
		},
		click( x: number, y: number, input: WorldClickInput = {} ) {
			if ( input.double && ports.frontendPhase() !== "world" ) return;
			if ( ports.isRace() ) {
				const race = ports.pickRace( x, y );
				if ( race !== null ) ports.chooseRace( race );
				return;
			}
			if ( ports.isDock() ) {
				dockPress( x, y );
				return;
			}
			worldPress( x, y, input );
		},
		/*
		================
		playerMenu

		Port-only, not native (v1.696 interface, #5118): the right-click
		target menu (0x7ebd10). Picks only another player; selection belongs
		to the UI after its modal gates.
		================
		*/
		playerMenu( x: number, y: number, uiX: number, uiY: number ) {
			const game = ports.gameplay();
			if ( !inWorld() || !game?.localGid ) return;
			const gid = ports.pickEntity( x, y, game.localGid );
			if ( gid === null || gid === game.localGid || ports.read( gid )?.kind !== "player" ) return;
			ports.uiEvent( { kind: "player-menu", gid, x: uiX, y: uiY } );
		},
		/*
		================
		dockPick

		The last dock press and what it picked, for the status readout.
		================
		*/
		dockPick: () => lastDockPick
	};
}
