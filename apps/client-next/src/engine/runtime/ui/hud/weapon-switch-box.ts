/*
===========================================================================

weapon-switch-box.ts - the weapon switch scroll's two questions (port-only)

The box asks the new weapon's race, then its kind. cos-hud.ts owns the step;
this file says what the box shows and which control ids it uses. The refusal
is Cancel on the first step and Back on the second.

===========================================================================
*/
import { weaponRaceName } from "@/engine/foundation/gameplay/weapon-switch";
import { weaponTypeSymbol } from "@/engine/foundation/ui/item-tooltip";
import type { ChoiceBox } from "./choice-box";

// Every control of the box starts with this.
export const WEAPON_SWITCH_BOX = "weapon-switch";
export const WEAPON_SWITCH_RACE_PREFIX = "weapon-switch-race:";
export const WEAPON_SWITCH_KIND_PREFIX = "weapon-switch:";
export const WEAPON_SWITCH_CANCEL = "weapon-switch-cancel";

type Copy = ( key: string ) => string;

/*
================
raceStep
================
*/
function raceStep( races: readonly number[], copy: Copy ): ChoiceBox {
	return {
		title: copy( "UIIT_PORT_WEAPON_SWITCH" ),
		question: copy( "UIIT_PORT_WEAPON_SWITCH_RACE" ),
		rows: races.map( race => ({ id: WEAPON_SWITCH_RACE_PREFIX + race, caption: weaponRaceName( race ) }) ),
		refuse: { id: WEAPON_SWITCH_CANCEL, caption: copy( "UIIT_CTL_CANCEL" ) }
	};
}

/*
================
kindStep
================
*/
function kindStep( kinds: readonly number[], copy: Copy ): ChoiceBox {
	const name = ( kind: number ) => copy( weaponTypeSymbol( kind ) ?? "" ) || String( kind );
	return {
		title: copy( "UIIT_PORT_WEAPON_SWITCH" ),
		question: copy( "UIIT_PORT_WEAPON_SWITCH_KIND" ),
		rows: kinds.map( kind => ({ id: WEAPON_SWITCH_KIND_PREFIX + kind, caption: name( kind ) }) ),
		refuse: { id: WEAPON_SWITCH_CANCEL, caption: copy( "UIIT_PORT_WEAPON_SWITCH_BACK" ) }
	};
}

/*
================
weaponSwitchBox

The step to draw, from the races and kinds on offer (cos-hud.ts), or null
while the scroll asks nothing.
================
*/
export function weaponSwitchBox(
	races: readonly number[],
	kinds: readonly number[],
	copy: Copy
): ChoiceBox | null {
	if ( races.length > 0 ) return raceStep( races, copy );
	return kinds.length > 0 ? kindStep( kinds, copy ) : null;
}
