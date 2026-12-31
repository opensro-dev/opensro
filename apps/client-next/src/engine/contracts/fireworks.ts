/*
===========================================================================

fireworks.ts - a firework show as the server announces it

Port-only, custom (SRO_FIREWORKS). The server says who lit which show
where and how far into it the clock stands; the picture is made by the
client alone (foundation/fireworks/).

===========================================================================
*/

/*
================
FireworkShow

seed picks the show (foundation/fireworks/show.ts buildShow); x, y and z
are its middle inside region.
================
*/
export interface FireworkShow {
	readonly id: number;
	readonly seed: number;
	readonly regionId: number;
	readonly x: number;
	readonly y: number;
	readonly z: number;
	// The simulation clock's time of the show's first second, ms.
	readonly startMs: number;
	readonly starter: string;
}

/*
================
FireworksShown

One show at one moment, as the renderer draws it and the audio owner plays
it. facing is the way the player looked when it began (radians, 0 along
+Z), night how far the scene is darkened for it and nearness how much of it
reaches the player, both 0 to 1.
================
*/
export interface FireworksShown {
	readonly show: FireworkShow;
	readonly seconds: number;
	readonly facing: number;
	readonly night: number;
	readonly nearness: number;
}
