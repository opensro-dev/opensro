/*
===========================================================================

runtime-world-publication.ts - one world publication received

The worker publishes the world as ordered batches. Each is applied to the
presentation, its lifecycle events reach the characters, its movement
diagnostics reach the bug reporter, and it is acknowledged (an
unacknowledged journal fails the session).

A batch that clears the world resets every world owner. An attempted
connection publishes that clear before admission, so while the dock is up
the dock's shared renderer resources are kept and the reset waits until
the frontend starts loading the world.

The presented chat log is the browser's record of the conversation
(chat-history.ts; port-only, default by owner decision 2026-11-26): it is
written when its tail moved, and an empty log writes nothing, so a
departure never erases the record a reload will restore.

===========================================================================
*/
import type { MovementDiagnostic } from "@/engine/contracts/movement-diagnostic";
import type { WorldBatch } from "@/engine/contracts/world";
import type { ChatLine } from "@/engine/contracts/gameplay";
import { streamsWorld } from "./runtime-phases";

// The phase a deferred reset waits for.
const LOADING_WORLD = "loading-world";

/*
================
PublicationPorts

apply answers whether the batch cleared the world. chatScope names the
record of the character in the world, or null outside one.
================
*/
export type PublicationPorts = {
	apply( batch: WorldBatch ): boolean;
	frontendPhase(): string;
	resetWorld(): void;
	lifecycle( events: WorldBatch["events"] ): void;
	movement( record: MovementDiagnostic | Readonly<Record<string, unknown>> ): void;
	localGid(): number | undefined;
	ack( sequence: number ): void;
	chatLines(): readonly ChatLine[] | undefined;
	chatScope(): string | null;
	saveChat( scope: string, lines: readonly ChatLine[] ): void;
};

/*
================
createWorldPublication
================
*/
export function createWorldPublication( ports: PublicationPorts ) {
	let pendingReset = false;
	// The chat record last written, as the scope and tail it was written
	// from: an unchanged tail writes nothing.
	let savedChatSignature = "";

	/*
	================
	diagnostics
	================
	*/
	function diagnostics( batch: WorldBatch ) {
		for ( const event of batch.events ) {
			if ( event.kind === "movement-diagnostic" ) {
				ports.movement( { ...event, worldSequence: batch.sequence, localGid: ports.localGid() } );
			} else if ( event.kind === "reset" ) {
				ports.movement( { event: "world-reset", epoch: event.epoch, worldSequence: batch.sequence } );
			}
		}
	}

	/*
	================
	saveChat
	================
	*/
	function saveChat() {
		const lines = ports.chatLines(), scope = ports.chatScope();
		if ( scope === null || !lines || lines.length === 0 ) return;
		const signature = scope + ":" + lines.length + ":" + (lines[lines.length - 1]?.sequence ?? 0);
		if ( signature === savedChatSignature ) return;
		savedChatSignature = signature;
		ports.saveChat( scope, lines );
	}

	return {
		/*
		================
		receive
		================
		*/
		receive( batch: WorldBatch ) {
			if ( ports.apply( batch ) ) {
				if ( streamsWorld( ports.frontendPhase() ) ) ports.resetWorld();
				else pendingReset = true;
			}
			ports.lifecycle( batch.events );
			diagnostics( batch );
			ports.ack( batch.sequence );
			saveChat();
		},
		/*
		================
		settle

		The deferred reset, once the frontend loads the world.
		================
		*/
		settle( phase: string ) {
			if ( !pendingReset || phase !== LOADING_WORLD ) return;
			pendingReset = false;
			ports.resetWorld();
		}
	};
}
