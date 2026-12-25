/*
===========================================================================

job-honor-copy.mjs - shared text for the Job Honor board and nameplates

===========================================================================
*/
import "./native-source-loader.mjs";

const { createPortCopy } = await import( "../../src/engine/foundation/ui/port-copy.ts" );
const portCopy = createPortCopy();

// The shipped v1.150 rows the window reuses beside the port's own table.
const SHIPPED = new Map( [
	[ "UIIT_CTL_CHAT_ALL", "All" ],
	[ "UIIT_CTL_WNETWORK_THIEF", "Thief" ],
	[ "UIIT_CTL_WNETWORK_HUNTER", "Hunter" ],
	[ "UIIT_STT_GOLD", "Gold" ],
	[ "UIIT_STT_TITLE", "Name" ]
] );

/*
================
jobHonorTestCopy

Use the real port table and supply only the native rows these tests need.
================
*/
/** @param {string} key */
export function jobHonorTestCopy( key ) {
	return portCopy( key ) || SHIPPED.get( key ) || "";
}
