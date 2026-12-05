/*
===========================================================================

runtime-session-commands.ts - commands on their way to the session

Every command the interface, the frontend and the reporters send to the
worker's session passes here, where the main thread adds what only it
knows at the moment of the press:

- A world entry goes ahead with the chat lines the browser kept for that
  character (chat-history.ts; port-only, not native - default by owner
  decision 2026-11-26), so the worker can spend them at its bootstrap,
  and marks this tab's character for the restore gate after a reload
  (#5496).
- A skill aimed at the ground takes the ground under the cursor.
- 6FCD50 and 6A2350 case 2 read the Alt state when the press executes.
- A move with a known destination is predicted by the mover (#1571).

===========================================================================
*/
import type { Pose } from "@/engine/contracts/gameplay";
import type { GroundPickQuery } from "@/engine/contracts/navigation";
import type { SessionCommand } from "@/engine/contracts/session";
import type { StoredChatLine } from "@/engine/foundation/gameplay/chat-history";

type EnterWorld = Extract<SessionCommand, { kind: "enter-world"; }>;

/*
================
SessionCommandPorts

session sends a command and answers its input sequence. startEntry asks
the frontend to begin the entry; false when it will not.
================
*/
export type SessionCommandPorts = {
	session( command: SessionCommand ): number | undefined;
	startEntry(): boolean;
	chatHistory( character: string ): readonly StoredChatLine[];
	markTabCharacter( name: string ): void;
	groundAtPointer(): GroundPickQuery | null;
	altHeld(): boolean;
	predictGoal( seq: number, destination: Pose ): void;
};

/*
================
createSessionCommands
================
*/
export function createSessionCommands( ports: SessionCommandPorts ) {
	/*
	================
	enterWorld
	================
	*/
	function enterWorld( command: EnterWorld ) {
		if ( !ports.startEntry() ) return;
		ports.session( {
			kind: "chat-history",
			name: command.character,
			lines: ports.chatHistory( command.character )
		} );
		ports.markTabCharacter( command.character );
		ports.session( command );
	}

	/*
	================
	withGroundQuery
	================
	*/
	function withGroundQuery( command: SessionCommand ): SessionCommand {
		if ( command.kind !== "gameplay" || command.command.kind !== "skill" ) return command;
		const query = ports.groundAtPointer();
		return query ? { ...command, command: { ...command.command, query } } : command;
	}

	/*
	================
	withAlt
	================
	*/
	function withAlt( command: SessionCommand ): SessionCommand {
		if ( command.kind !== "gameplay" ) return command;
		if ( command.command.kind !== "skill" && command.command.kind !== "cos-pet-attack" ) return command;
		return ports.altHeld() ? { ...command, command: { ...command.command, alt: true } } : command;
	}

	return {
		/*
		================
		send
		================
		*/
		send( command: SessionCommand ) {
			if ( command.kind === "enter-world" ) {
				enterWorld( command );
				return;
			}
			const sent = withAlt( withGroundQuery( command ) ), seq = ports.session( sent );
			if ( seq === undefined || sent.kind !== "gameplay" || sent.command.kind !== "move" ) return;
			ports.predictGoal( seq, sent.command.destination );
		}
	};
}
