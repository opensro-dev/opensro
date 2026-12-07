/*
===========================================================================

worldLayers.mjs - which placements belong to a seasonal world layer

The later client's seasonal decoration (Halloween towns and the other
event layers) is imported into the game root's own .o2 files by
scripts/content/world_layer_import.py, which also writes Map/
layerobject.json into the extracted tree: the layers it imported and
the (region, uid, layer) of every member placement. A game tree without
the file has no layers.

The region bundle tags each member placement with its layer so the
client draws it only while that layer's event group is active.

===========================================================================
*/
import { buildGameTree } from "../../../lib/gameTree.mjs";

export const WORLD_LAYER_TABLE = "layerobject.json";
export const WORLD_LAYER_FORMAT = "opensro-world-layers-v1";
// The table's game path: the import lays it over the Map archive.
export const WORLD_LAYER_TABLE_GAME_PATH = `Map/${WORLD_LAYER_TABLE}`;
const UID_MASK = 0xffff;

// One parsed table per game tree: a test that swaps the tree reads its
// own table, and a tree is never mutated under a build.
const tables = new WeakMap();

/*
================
parseWorldLayerTable

{ layers, members } from the table's JSON text: members maps
"region:uid" (uid as its 16 bits) to the layer id.
================
*/
export function parseWorldLayerTable( text, sourcePath = WORLD_LAYER_TABLE ) {
	const table = JSON.parse( text );
	if (
		table?.format !== WORLD_LAYER_FORMAT || !Array.isArray( table.layers ) || !Array.isArray( table.placements )
	) {
		throw new Error( `${sourcePath}: not a ${WORLD_LAYER_FORMAT} table` );
	}
	const layers = new Set( table.layers.map( layer => layer.id ) );
	const members = new Map();
	for ( const row of table.placements ) {
		const [region, uid, layer] = row;
		if ( !Number.isInteger( region ) || !Number.isInteger( uid ) || !layers.has( layer ) ) {
			throw new Error( `${sourcePath}: invalid placement row ${JSON.stringify( row )}` );
		}
		members.set( `${region}:${uid & UID_MASK}`, layer );
	}
	return { layers: table.layers, members };
}

/*
================
readWorldLayerTable

The game tree's table, read once per tree; an absent file is an empty
table.
================
*/
export function readWorldLayerTable() {
	const tree = buildGameTree();
	let table = tables.get( tree );
	if ( !table ) {
		table = Promise.resolve().then( () => {
			try {
				return parseWorldLayerTable( tree.read( WORLD_LAYER_TABLE_GAME_PATH ).toString( "utf8" ) );
			} catch ( error ) {
				if ( error.code === "ENOENT" ) return { layers: [], members: new Map() };
				throw error;
			}
		} );
		tables.set( tree, table );
	}
	return table;
}

/*
================
placementLayer

The layer a parsed .o2 placement belongs to, or undefined. The parser
gives regionId as hex text and uid signed.
================
*/
export function placementLayer( table, placement ) {
	return table.members.get( `${Number( placement.regionId )}:${placement.uid & UID_MASK}` );
}
