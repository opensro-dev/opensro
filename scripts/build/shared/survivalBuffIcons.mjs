/*
===========================================================================

survivalBuffIcons.mjs - the survival arena's buff icons

Port-only, not native: the Sook survival arena's virtual timed jobs
(param-job.ts) draw owned art, painted as PNGs under docs/features/assets/
survival and published as the NTX containers the client loads
(port_icon_textures.py). cifResources.mjs runs it beside the pet gear
icons (petItemIcons.mjs).

===========================================================================
*/
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NATIVE_IMAGE_SUFFIX } from "./assetPaths.mjs";
import { runDeclaredPython } from "./declaredPython.mjs";
import { writeIntoPublicTree } from "./publicWrite.mjs";
import { publicRoot } from "./resourceIo.mjs";

// The port-only survival arena's buff icons (param-job.ts), their painted
// sources, the script that makes their containers and where they publish.
const SURVIVAL_BUFF_ICONS = [
	"arena-ward",
	"damage-surge",
	"unstoppable",
	"unkillable",
	"arcane-spring",
	"fire-pit",
	"mirror-shell",
	"chain-reaction",
	"fleetfoot"
];
const SURVIVAL_ART_ROOT = fileURLToPath( new URL( "../../../docs/features/assets/survival/", import.meta.url ) );
const PORT_ICON_TEXTURES = fileURLToPath( new URL( "./port_icon_textures.py", import.meta.url ) );
const SURVIVAL_ICON_PUBLIC_ROOT = "/assets/images/Media_extracted/icon/port/survival/";

/*
================
buildSurvivalBuffIcons

Owned art for the port-only arena's virtual timed jobs (param-job.ts names
each "port/survival/<name>.ddj"). The client loads every icon as
"<name>.texture", so the painted PNGs are published as NTX containers
(port_icon_textures.py); a PNG under the icon's name was a file the client
never asked for, and every arena buff drew the default icon (#5535).
================
*/
export async function buildSurvivalBuffIcons() {
	const sources = SURVIVAL_BUFF_ICONS.map( name => path.join( SURVIVAL_ART_ROOT, `${name}.png` ) );
	const { stdout } = await runDeclaredPython( [ PORT_ICON_TEXTURES, ...sources ], {
		task: "Survival buff icon export"
	}, {
		reads: sources
	} );
	const files = [];
	for ( const icon of JSON.parse( stdout ) ) {
		const name = path.basename( icon.path, ".png" );
		const publicPath = `${SURVIVAL_ICON_PUBLIC_ROOT}${name}${NATIVE_IMAGE_SUFFIX}`;
		await writeIntoPublicTree(
			path.join( publicRoot, publicPath.slice( 1 ) ),
			Buffer.from( icon.texture, "base64" )
		);
		files.push( publicPath );
	}
	return files;
}
