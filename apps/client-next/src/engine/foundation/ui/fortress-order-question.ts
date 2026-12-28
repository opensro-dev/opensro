/*
===========================================================================

fortress-order-question.ts - what the fortress map asks before an order

CIFFortressMap raises message box kinds 0x27 to 0x29 for a repair (65D3D7), a
construction (65D257) and an upgrade (65D6A6); 527420 fills in the standing
structure's name and the price.

===========================================================================
*/
import { fortressRepairPrice, type FortressStructureReference } from "@/engine/foundation/gameplay/fortress-map";
import { fortressWarFormat } from "./fortress-war-apply";

export interface FortressOrder {
	readonly kind: "construct" | "upgrade" | "repair";
	readonly structure: FortressStructureReference | undefined;
	readonly hp: number;
}

/*
================
fortressOrderQuestion

The box's heading (530CCC: the repair's own, else the structure menu's) and
its text. An upgrade and a construction cost gold and guild points (+0x264,
+0x268), a repair the 65D340 price.
================
*/
export function fortressOrderQuestion( copy: ( key: string ) => string, { kind, structure, hp }: FortressOrder ) {
	const name = structure ? copy( structure.name ) : "";
	if ( kind === "repair" ) {
		const price = structure ? fortressRepairPrice( structure, hp ) : 0;
		return {
			heading: copy( "UIIT_STT_FORT_BATTLEAIDE_REPAIR_TITLE" ),
			order: fortressWarFormat( copy( "UIIT_MSG_FORT_BATTLEAIDE_REPAIR_WINDOW" ), [ name, price ] )
		};
	}
	const text = kind === "construct" ?
		"UIIT_MSG_FORT_BATTLEAIDE_CONSTRUCTION_WINDOW" :
		"UIIT_MSG_FORT_BATTLEAIDE_UPGRADE_WINDOW";
	return {
		heading: copy( "SN_FORTRESS_BATTLEAIDE_STRUCTURE" ),
		order: fortressWarFormat( copy( text ), [
			name,
			structure?.upgradeGold ?? 0,
			structure?.upgradeGuildPoints ?? 0
		] )
	};
}
