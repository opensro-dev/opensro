/*
===========================================================================

defaultWearPolicy.mjs - the shard language that selects default-wear rows

Owns one fact: the native client's configured language, read from type.txt
at the root of Media.pk2. The default-wear build indexes its localized rows
by this code, so the code table lives here and nowhere else.

===========================================================================
*/

import { buildGameTree } from "../../lib/gameTree.mjs";

// Game path of the client configuration file inside Media.pk2.
const TYPE_TXT_GAME_PATH = "Media/type.txt";

// Language names in native code order: the index is the code the
// default-wear tables are keyed by.
const LANGUAGE_NAMES = [ "Korean", "Chinese", "Taiwan", "Japan", "English", "Vietnam" ];

/*
================
defaultWearLanguage

The Language value of type.txt as its native code; a missing or unknown
value throws, because guessing would publish another locale's wear rows.
================
*/
export function defaultWearLanguage() {
	const source = buildGameTree().read( TYPE_TXT_GAME_PATH ).toString( "utf8" );
	const language = /^Language\s*=\s*"([^"]+)"/m.exec( source )?.[1];
	const code = LANGUAGE_NAMES.indexOf( language );
	if ( code < 0 ) throw Error( "Missing native type.txt Language" );
	return code;
}
