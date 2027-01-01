/*
===========================================================================

cosBands.mjs - which companions the client can be shown

A companion's band is TypeID4 of its reference (TypeID 1/2/3). v1.150 has six:
1 riding mount, 2 transport, 3 attack pet, 4 pickup pet, 5 guild soldier and
6 quest companion. The battering ram (10) and the catapult (11) of a fortress
war are port-only, later-native (v1.696, #4982): data without them has no such
row, so they need no switch here.

===========================================================================
*/
const FIRST_BAND = 1;
const LAST_BAND = 6;
const SIEGE_ENGINE_BANDS = [ 10, 11 ];

/*
================
siegeEngineBand
================
*/
export function siegeEngineBand( band ) {
	return SIEGE_ENGINE_BANDS.includes( band );
}

/*
================
shownCosBand
================
*/
export function shownCosBand( band ) {
	return band >= FIRST_BAND && band <= LAST_BAND || siegeEngineBand( band );
}
