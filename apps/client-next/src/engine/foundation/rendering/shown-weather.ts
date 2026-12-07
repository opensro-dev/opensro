/*
===========================================================================

shown-weather.ts - the weather the renderer is handed

Port-only, not native: Experimental > Hide weather. Every weather effect
the renderer draws (the rain and snow particles, the storm sky and fog,
the thunder, the hidden lens flare) reads the one value the runtime passes
to setWeather, so drawing it clear here turns all of them off together.
The server's weather and a character's own rain are left as they are;
only this screen changes.

===========================================================================
*/
import type { WeatherOptions } from "@/engine/foundation/gameplay/weather";

// 0x3BDE mode 1 is clear; amount 0 lets an active rain fade out
// (advanceWeatherAmount) instead of vanishing in one frame.
const CLEAR_WEATHER = { mode: 1, amount: 0 } as const;

/*
================
shownWeather

The weather to draw: as given, or clear while the player hides weather.
Null (no world presented) stays null.
================
*/
export function shownWeather( weather: WeatherOptions | null, hidden: boolean ): WeatherOptions | null {
	return weather !== null && hidden ? CLEAR_WEATHER : weather;
}
