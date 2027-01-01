/*
===========================================================================

cos-bands.ts - which companions are vehicles

A companion's band is TID4 of its type word. v1.150 rides two of them, the
horse (1) and the trade transport (2). The battering ram (10) and the
catapult (11) of a fortress war are port-only, later-native (v1.696, #4982),
behind the server's SRO_FORTRESS_SIEGE_ENGINES: their packets have the
transport's layout, and they carry no bag.

===========================================================================
*/
const RIDING = 1;
const TRANSPORT = 2;
const BATTERING_RAM = 10;
const CATAPULT = 11;

/*
================
siegeEngineBand
================
*/
export function siegeEngineBand( band: number ): boolean {
	return band === BATTERING_RAM || band === CATAPULT;
}

/*
================
vehicleBand
================
*/
export function vehicleBand( band: number ): boolean {
	return band === RIDING || band === TRANSPORT || siegeEngineBand( band );
}
