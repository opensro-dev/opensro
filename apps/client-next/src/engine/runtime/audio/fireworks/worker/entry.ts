/*
===========================================================================

entry.ts - the worker that makes a firework show's sounds

Port-only, custom (SRO_FIREWORKS). Synthesizing the fifteen sounds takes
more than a second, far too long for a frame, so it runs here: the
launches first, for they are heard first. Each sound is sent as it is
made; the owner (fireworks.ts) ends the worker after the last.

===========================================================================
*/

import { type MadeSound, makeSound, SOUND_NAMES, type SoundName } from "@/engine/foundation/fireworks/sound";

const port = self as unknown as { postMessage( message: MadeSound, transfer: Transferable[] ): void; };

/*
================
sendToHost
================
*/
function sendToHost( name: SoundName ) {
	const channels = makeSound( name );
	port.postMessage( { name, channels }, channels.map( channel => channel.buffer ) );
}

SOUND_NAMES.forEach( sendToHost );
