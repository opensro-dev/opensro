/*
===========================================================================

fortress-tax-notice.ts - what the fortress manager's tax answers say

The tax window asks with 0x71E1 actions 0 (query), 1 (rate) and 2
(collect). A done answer reports the new rate or the levied gold; a
refusal on the wrong day names the right one.

===========================================================================
*/
import type { FortressState } from "@/engine/foundation/gameplay/fortress";
import type { FortressServiceReply } from "@/engine/foundation/gameplay/fortress-services";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";

const TAX_RATE = 1, TAX_COLLECT = 2;
const REFUSED = 2;
// The refusal outside the tax period (apps/server domain FortressTaxErrPeriod).
const OUTSIDE_TAX_PERIOD = 0x08;

/*
================
fortressTaxRefusal

Port-only text: v1.150 says only that tax business "is not allowed in this
period" (category 0x1E code 8) and shows the period nowhere, so a holder
cannot learn the day. Every other refusal keeps its native line (null).
================
*/
export function fortressTaxRefusal( service: FortressServiceReply | undefined ): SystemNotice | null {
	if ( !service || service.result !== REFUSED || service.error !== OUTSIDE_TAX_PERIOD ) return null;
	if ( service.action !== TAX_RATE && service.action !== TAX_COLLECT ) return null;
	return {
		key: "UIIT_PORT_FORTRESS_TAX_DAY",
		value: 0,
		nativeType: 0,
		localizedArguments: [ "UIIT_PORT_FORTRESS_TAX_PERIOD" ]
	};
}

/*
================
fortressTaxNotice

754A40 cases 0..2 after a successful 0xB1E1. A query names the window's
fortress; a rate change reports that fortress and the new ratio
(CIFTaxManagement_ApplyTaxRateResult 665730, which says nothing until a
query has filled the window); a collection reports the levied gold.
================
*/
export function fortressTaxNotice(
	state: FortressState,
	fortress: number | null
): { readonly fortress: number | null; readonly notice: SystemNotice | null; } {
	const service = state.service;
	if ( !service || service.result !== 1 ) return { fortress, notice: null };
	if ( service.action === 0 ) return { fortress: service.fortress ?? null, notice: null };
	if ( service.action === TAX_RATE && fortress !== null ) {
		const name = state.fortresses.find( row => row.id === fortress )?.nameStrId ?? null,
			rate = service.taxRate ?? 0;
		return {
			fortress,
			notice: {
				key: "UIIT_MSG_FORT_MANAGER_TAXCHANGE_COMPLETE",
				value: rate,
				localizedArguments: [ name, null ],
				arguments: [ "", String( rate ) ]
			}
		};
	}
	if ( service.action === TAX_COLLECT ) {
		return {
			fortress,
			notice: { key: "UIIT_MSG_FORT_MANAGER_TAXLEVY_COMPLETE", value: 0, arguments: [ service.gold ?? "0" ] }
		};
	}
	return { fortress, notice: null };
}
