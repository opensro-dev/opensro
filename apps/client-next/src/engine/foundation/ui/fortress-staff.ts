/*
===========================================================================

fortress-staff.ts - what the fortress manager says about hiring staff

Each staff member costs the same: 5D7AD0 prints the fee behind the hire row
and 5D3880 again in the question.

===========================================================================
*/
import { fortressWarFormat } from "./fortress-war-apply";

// 0x7530 gold and 0xBB8 guild points.
const FEE_GOLD = 30000;
const FEE_GUILD_POINTS = 3000;
const SMITH = 2;
const TRAINER = 4;

/*
================
fortressStaffFee
================
*/
export function fortressStaffFee( copy: ( key: string ) => string ): string {
	return fortressWarFormat( copy( "SN_FORTRESS_MANAGER_EMPLOY_FEE" ), [ FEE_GOLD, FEE_GUILD_POINTS ] );
}

/*
================
fortressStaffQuestion

flag is the staff member's bit: the battle aide's, the smith's or the
trainer's.
================
*/
export function fortressStaffQuestion( copy: ( key: string ) => string, flag: number ): string {
	const staff = flag === TRAINER ? "TRAINER" : flag === SMITH ? "SMITH" : "BATTLEAID";
	return fortressWarFormat( copy( "UIIT_MSG_FORT_MANAGER_EMPLOY_WINDOW" ), [
		copy( "SN_FORTRESS_MANAGER_NPC_NAME_" + staff ),
		FEE_GOLD,
		FEE_GUILD_POINTS
	] );
}
