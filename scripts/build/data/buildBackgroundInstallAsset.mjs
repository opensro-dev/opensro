/*
===========================================================================

buildBackgroundInstallAsset.mjs - what the client installs after world entry

The retail client reads its interface art from the local PK2 and plays
every effect sound and effect on demand: the sound
cache (SoundResourceCache_Acquire, 8F7F90) loads a sound synchronously on
its first play and keeps released sounds on an LRU list. That is instant
because the archive is on the local disk. In the browser the same first play
is a network round trip, so the first hit, swing or skill of a session lags.

The port keeps the retail play path and makes the archive local instead:
this step publishes /assets/delivery/background-install.json, the ordered
list of presentation files combat can trigger, and the client installs them
into its persistent asset store once the world is ready. Later plays read
local bytes, as retail does.

The interface is the same case. Retail opens a window on the frame it is
asked for; the browser fetched each image on first use, so a first shop or
storage opened seconds late (#3977).

Tiers are installed in order:
- interface: every interface image (the native-ui pack's own eligibility,
  uiImageEligibility.mjs) and every item and skill icon (the ui-icons pack,
  assetPackOwnership.mjs), so this list and the packs cannot disagree;
- combat: the player's own sounds (swings, hits, footsteps, damage),
  skill and common sounds, pet sounds, particle textures and skill-stage
  models;
- world-sounds: every other effect sound (monster families, ambience,
  fireworks).
- rest: every other published file (world art, models, maps, data).
  The interface, combat and world-sounds tiers are the essentials and
  install whether or not the player asks for more; the rest installs
  only behind the Experimental "Download the whole game" row (#3926),
  so off is exactly the install above. The client, not this list,
  holds that gate.
Music is not listed: it streams per region, as retail does.

===========================================================================
*/

import { mkdir } from "node:fs/promises";
import path from "node:path";

import {
	INSTALL_LIST_BYTES,
	MAX_INSTALL_PATHS
} from "../../../apps/client-next/src/engine/runtime/assets/worker/install.ts";
import { imagePackGroup } from "../assetPackOwnership.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { currentClaims, isClaimed, isPublicationOpen } from "../shared/publicationLedger.mjs";
import { uiImagePreloadReason } from "../shared/uiImageEligibility.mjs";
import { listFiles } from "../../lib/fsUtils.mjs";
import { publicRoot as defaultPublicRoot } from "../world/paths.mjs";

export const BACKGROUND_INSTALL_PUBLIC_PATH = "/assets/delivery/background-install.json";
export const BACKGROUND_INSTALL_FORMAT = "sro-background-install";
export const BACKGROUND_INSTALL_VERSION = 1;

const EFFECT_SOUND_ROOT = "/assets/audio/sfx/prim/snd/";
// Music streams per region and is never installed (audioResources.mjs
// publishes it under this root).
const MUSIC_ROOT = "/assets/audio/music/";
const COMBAT_SOUND_FOLDERS = [ "player", "skill", "skill2", "common", "cos", "ui" ];
const PARTICLE_TEXTURE_ROOT = "/assets/images/particles_extracted/";
const SKILL_STAGE_MODEL_ROOT = "/assets/skillfx/";

/*
================
backgroundInstallTier

The tier a published file belongs to, or null when it is never installed
in the background (music alone: it streams per region). Everything else
delivered is in some tier, so the whole game is listed (#3926); which
tiers the client walks is its own gate. `publicPath` is lower-case;
`inventory` holds every published path, lower-case (an image's state
siblings decide whether it is interface art).
================
*/
export function backgroundInstallTier( publicPath, inventory ) {
	if ( publicPath.startsWith( MUSIC_ROOT ) ) return null;
	if ( publicPath.startsWith( EFFECT_SOUND_ROOT ) ) {
		const folder = publicPath.slice( EFFECT_SOUND_ROOT.length ).split( "/" )[0];
		return COMBAT_SOUND_FOLDERS.includes( folder ) ? "combat" : "world-sounds";
	}
	if ( publicPath.startsWith( PARTICLE_TEXTURE_ROOT ) ) return "combat";
	if ( publicPath.startsWith( SKILL_STAGE_MODEL_ROOT ) && publicPath.endsWith( ".glb" ) ) return "combat";
	if ( uiImagePreloadReason( publicPath, inventory ) || imagePackGroup( publicPath ) === "ui-icons" ) {
		return "interface";
	}
	return "rest";
}

/*
================
buildBackgroundInstallAsset

Lists the published files by tier, sorted for a stable output, and
publishes the install list. Returns the per-tier file counts. Inside a
build only files a current owner produced are listed (currentClaims, as
the UI preload sweep): a stale file a switched-off layer left on disk (the
Battle Arena coin's icon) would otherwise become a manifest dependency,
and the audit would refuse the build instead of archiving the file.
================
*/
export async function buildBackgroundInstallAsset( { publicRoot = defaultPublicRoot, claimed } = {} ) {
	const owned = claimed ?? (isPublicationOpen() ? await currentClaims() : null);
	const paths = (await listFiles( path.join( publicRoot, "assets" ), { missing: "empty" } ))
		.map( file => "/" + path.relative( publicRoot, file ).split( path.sep ).join( "/" ) )
		.filter( publicPath => !owned || isClaimed( publicPath, owned ) );
	const document = backgroundInstallDocument( paths );
	const target = path.join( publicRoot, ...BACKGROUND_INSTALL_PUBLIC_PATH.slice( 1 ).split( "/" ) );
	await mkdir( path.dirname( target ), { recursive: true } );
	await publishBytesAtomically( target, installListBytes( document ), {
		logLabel: "background-install"
	} );
	return Object.fromEntries( document.tiers.map( tier => [ tier.name, tier.paths.length ] ) );
}

/*
================
installListBytes

The list as published. Over a limit the client reads it under, the client
drops it whole and installs nothing without telling anyone, so the build
stops here instead.
================
*/
export function installListBytes( document ) {
	const bytes = Buffer.from( JSON.stringify( document ) );
	const paths = document.tiers.reduce( ( total, tier ) => total + tier.paths.length, 0 );
	if ( bytes.length > INSTALL_LIST_BYTES || paths > MAX_INSTALL_PATHS ) {
		throw new Error(
			`background install list is over the client's limit: ${bytes.length} of ${INSTALL_LIST_BYTES} bytes, ` +
				`${paths} of ${MAX_INSTALL_PATHS} paths`
		);
	}
	return bytes;
}

/*
================
backgroundInstallDocument

Derive from the actual publication. Pack-only releases have no loose asset
tree, so their route set is the authority rather than a development sidecar.
================
*/
export function backgroundInstallDocument( paths ) {
	const tiers = { "interface": [], "combat": [], "world-sounds": [], "rest": [] };
	const inventory = new Set( paths.map( publicPath => publicPath.toLowerCase() ) );
	for ( const publicPath of new Set( paths ) ) {
		// Precompressed sidecars are served in place of their base file.
		if ( /\.(?:br|gz|zst)$/i.test( publicPath ) ) continue;
		const tier = backgroundInstallTier( publicPath.toLowerCase(), inventory );
		if ( tier ) tiers[tier].push( publicPath );
	}
	const document = {
		format: BACKGROUND_INSTALL_FORMAT,
		version: BACKGROUND_INSTALL_VERSION,
		tiers: Object.entries( tiers ).map( ( [name, paths] ) => ({ name, paths: paths.sort() }) )
	};
	return document;
}
