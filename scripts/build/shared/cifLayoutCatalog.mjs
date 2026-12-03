import { RESINFO_FOLDER } from "../../lib/gameTree.mjs";
import { listGameTextDataShards } from "./textDataIo.mjs";
import { compareText } from "./textOrder.mjs";

// A resinfo layout file.
const LAYOUT_FILE = /\.txt$/i;

/**
 * Every shipped resinfo file is a runtime-addressable native resource. The
 * previous hand allowlist made the generated class catalog advertise 188
 * layouts that the public asset boundary returned as 404. Discover the source
 * directory instead, deterministically, so publication and catalog ownership
 * cannot drift apart.
 */
export async function discoverCifLayouts( folder = RESINFO_FOLDER ) {
	return listGameTextDataShards( folder, LAYOUT_FILE )
		.sort( ( left, right ) => compareText( left, right ) );
}
