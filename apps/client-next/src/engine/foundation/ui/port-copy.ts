/*
===========================================================================

port-copy.ts - text the port adds under its own UIIT_PORT_ keys

The v1.150 text tables have no row for a line the port invents, so the
line rides a UIIT_PORT_ key and its English text lives here, resolved by
the HUD's copy (ui.ts hudCopy) like any textdata key: a notice names the
key and its arguments, never a finished English sentence.

  - the shop tabs the port synthesizes (port-shop-copy.ts);
  - the Enraged unique's appearance (port-only, custom,
    SRO_SERVER_MISSIONS F37): the unique's name, which carries its build
    ("[STR] Enraged Tiger Girl"), and its region's name, in the native
    appearance lines' voice.

===========================================================================
*/
import { portShopTabCopy } from "@/engine/foundation/ui/port-shop-copy";

// Port notice key -> its English template (unique-notices.ts
// ENRAGED_APPEAR_KEY names the first).
const PORT_NOTICE_COPY = {
	UIIT_PORT_ENRAGED_UNIQUE_APPEAR: "%s has appeared in %s!"
} as const;

/*
================
portCopy

The text of a port key; "" for any other key.
================
*/
export function portCopy( key: string ): string {
	const tab = portShopTabCopy( key );
	if ( tab ) return tab;
	return Object.hasOwn( PORT_NOTICE_COPY, key ) ? PORT_NOTICE_COPY[key as keyof typeof PORT_NOTICE_COPY] : "";
}
