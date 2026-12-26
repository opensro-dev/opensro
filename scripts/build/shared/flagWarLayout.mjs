/*
===========================================================================
flagWarLayout.mjs - paired CTF map, navigation and zone names
===========================================================================
*/
import { deployedSwitchOn, switchOn } from "../../lib/buildSettings.mjs";
import { createGameTree } from "../../lib/gameTree.mjs";
import { resolveVsroRoot } from "./laterClientRoot.mjs";

export const FLAG_WAR_MAP = "dungeon/wchina/event.dof";
const FLAG_WAR_FLOOR = "prim/mesh/dun/wchina/donhwang_cv_clone/floor_1/";

/*
================
flagWarLayout

The v1.188 event adds two camps and six passages. The v1.150 client
already has their models. Only the layout and the five existing floor
meshes differ. Keep these together so both projections use the same
doorways, including when switching between builds in the action cache.
================
*/
export function flagWarLayout() {
	return withFlagWarArchive( archive => {
		const files = new Map();
		files.set( FLAG_WAR_MAP, archive.read( "Data/" + FLAG_WAR_MAP ) );
		for (
			const file of [
				"room102event/stone_room102_event.bms",
				"room102event/stone_room103_event.bms",
				"passage04event/passage01_bottom04_event.bms",
				"passage05event/passage01_bottom05.bms",
				"passage06event/passage01_bottom06_event.bms"
			]
		) {
			const name = FLAG_WAR_FLOOR + file;
			files.set( name, archive.read( "Data/" + name ) );
		}
		return files;
	} );
}

/*
================
withFlagWarArchive
================
*/
export function withFlagWarArchive( read ) {
	if ( !extendedFlagWarEnabled() ) return null;
	const { root } = resolveVsroRoot();
	// A base-only installation can use the compact map. An explicit
	// request for the extended layout must still fail without its archive.
	if ( !root ) {
		if ( !switchOn( "SRO_FLAGWAR_EXTENDED_MAP" ) ) return null;
		throw new Error( "SRO_FLAGWAR_EXTENDED_MAP requires a later client archive (SRO_VSRO_ROOT)" );
	}
	const archive = createGameTree( { archiveRoot: root } );
	try {
		return read( archive );
	} finally {
		archive.close();
	}
}

/*
================
flagWarZoneNames

Only the seven FLAG_DH labels in the extended event map, from the
English column of its own zone table.
================
*/
export function flagWarZoneNames() {
	return withFlagWarArchive( archive => {
		const bytes = archive.read( "Media/server_dep/silkroad/textdata/textzonename.txt" );
		const names = {};
		for ( const line of bytes.toString( "utf16le" ).split( "\n" ) ) {
			const columns = line.split( "\t" );
			const key = columns[1];
			if ( columns[0] === "1" && key?.startsWith( "FLAG_DH_" ) && columns[8]?.trim() ) {
				names[key] = columns[8].trim();
			}
		}
		return names;
	} );
}

/*
================
extendedFlagWarEnabled
================
*/
export function extendedFlagWarEnabled( env = process.env ) {
	return deployedSwitchOn( "SRO_FLAGWAR_EXTENDED_MAP", env );
}
