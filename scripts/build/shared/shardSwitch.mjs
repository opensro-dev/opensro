/*
===========================================================================

shardSwitch.mjs - a port-only shard switch's posture, and its overlays

Port-only server switches (SRO_QINSHI_TOMB, SRO_MUHAN) append committed
overlay rows behind a flag, and the client bake must publish the same
rows exactly when the shard admits them. The bake follows the shard's
deployed posture, not a bare build env: an unset switch means what the
deployment means by it - the release profile's value, else the shard
registry's default. The bake once read unset as off while the shard
defaulted on, so the live shard spawned 79 species no shipped pack could
draw (#2024). The posture is the build's one resolution of it
(buildSettings.mjs, from build_env.py), heard as the reading lane's
input; this module adds each switch's own words and owns the overlay
files, so a third switch cannot copy the rule and drift.

===========================================================================
*/

import fs from "node:fs";
import path from "node:path";
import { splitTextDataRow } from "./textDataIo.mjs";
import { serverSourceRoot } from "../world/paths.mjs";
import { deployedWord } from "../../lib/buildSettings.mjs";

// The shard settings registry that holds every switch's default
// (shardsettings.go, the server's one owner).
const SHARD_REGISTRY = path.join( "internal", "config", "shardsettings", "shardsettings.go" );

/*
================
shardRegistryPath

The shard settings registry this module reads switch defaults from, for
the release's data key (serverDataKey.mjs), which must move when it does.
================
*/
export function shardRegistryPath() {
	return path.join( serverSourceRoot(), SHARD_REGISTRY );
}

/*
================
shardSwitchEnabled

An explicit value wins (any non-blank value, "off" included); unset or
blank takes the shard's deployed posture (buildSettings.mjs deployedWord).
onWords are the words the server's own reader accepts once trimmed and
folded to lower case: each switch mirrors its Go reader, and the readers
differ ("yes").
================
*/
export function shardSwitchEnabled( name, onWords ) {
	return onWords.includes( deployedWord( name ).trim().toLowerCase() );
}

/*
================
loadServerOverlayRows

One committed server overlay as column rows. The files are UTF-8,
tab-separated, in the exact v1.150 table column layout, with `#` or
`//` header comment lines and blank lines skipped (the server's
SplitTabbedText framing).
================
*/
export function loadServerOverlayRows( relativePath ) {
	const sourcePath = path.join( serverSourceRoot(), relativePath );
	const text = fs.readFileSync( sourcePath, "utf8" ).replace( /^﻿/, "" );
	const rows = [];
	for ( const line of text.split( /\r?\n/ ) ) {
		if ( !line.trim() ) continue;
		const cols = splitTextDataRow( line );
		const first = String( cols[0] ?? "" ).trim();
		if ( first.startsWith( "#" ) || first.startsWith( "//" ) ) continue;
		rows.push( cols );
	}
	return { sourcePath, rows };
}
