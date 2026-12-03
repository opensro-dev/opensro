/*
===========================================================================

copyMissionMinimapTileImages.mjs - publish the mission minimap tiles and
the dungeon minimap manifest

Copies the converted minimap art of the retail Media tree into the public
tree and writes /assets/data/mission-dungeon-minimap.json: every
dungeoninfo admission row with its sector, its DOF room labels and the
floor labels that resolve to shipped retail art. A DOF is probed under
its on-disk spelling, because the table names it with authored case.

===========================================================================
*/

import { readFile } from "node:fs/promises";
import { writeIntoPublicTree } from "../../shared/publicWrite.mjs";
import { gameImageTexture } from "../../textures/gameImages.mjs";
import { NATIVE_IMAGE_SUFFIX } from "../../shared/assetPaths.mjs";
import { claimPublicFile } from "../../shared/publicationLedger.mjs";
import path from "node:path";
import { imagePublicRoot, publicRoot, toHex16 } from "../paths.mjs";
import { uniqueStrings } from "../../shared/collections.mjs";
import { mapWithConcurrency } from "../../shared/asyncUtils.mjs";
import { decodeJmxText } from "../../shared/jmxBinaryReader.mjs";
import { writeJsonIfChanged } from "../../shared/jsonOut.mjs";
import { DUNGEON_INFO_PATH, readDungeonInfoRows } from "./dungeonInfo.mjs";
import { authoredBlockContainer, probeBlockDdsPayload } from "./blockTextures.mjs";
import { compareText } from "../../shared/textOrder.mjs";
import { buildGameTree } from "../../../lib/gameTree.mjs";

// A dungeoninfo DOF name lies under Data and separates folders with
// either slash.
const DOF_FOLDER = "Data";
const DOF_NAME_SEPARATORS = /[\\/]+/;

const MISSION_MINIMAP_SOURCE_DIRECTORIES = [ "minimap", "minimap_d" ];
// A DDJ wraps its DDS file in a 20-byte JMXVDDJ header.
const DDJ_HEADER_BYTES = 20;
const MISSION_DUNGEON_MINIMAP_MANIFEST_FORMAT = "sro-mission-dungeon-minimap-manifest";
const MISSION_DUNGEON_MINIMAP_MANIFEST_VERSION = 1;
const MISSION_DUNGEON_MINIMAP_MANIFEST_PUBLIC_PATH = "/assets/data/mission-dungeon-minimap.json";

export async function copyMissionMinimapTileImages( options = {} ) {
	const sourceDirectories = options.sourceDirectories ?? MISSION_MINIMAP_SOURCE_DIRECTORIES;
	const tiles = (
		await Promise.all(
			sourceDirectories.map( ( directoryName ) => listConvertedMinimapImages( directoryName ) )
		)
	)
		.flat()
		.sort( ( left, right ) => compareText( left.publicPath, right.publicPath ) );

	// Publish only tiles whose target is missing or stale: unconditionally rewriting
	// all ~3.3k tiles refreshed their mtimes every run, defeating downstream hash
	// caches. Every tile ships as an NTX1 .texture: a block-compressed retail
	// DDJ (DXT1, 3326 of 3331) with its authored blocks, the rest with their
	// own surface (gameImageTexture).
	const tree = buildGameTree();
	await mapWithConcurrency( tiles, 16, async ( tile ) => {
		// Fresh only when the published bytes are exactly what this code
		// makes from the archive entry, so a format change republishes.
		const source = await tree.read( tile.gamePath );
		const bytes = tile.block ?
			authoredBlockContainer( source, tile.gamePath ) :
			gameImageTexture( tile.gamePath, tree );
		const published = await readFile( tile.targetPath ).catch( () => null );
		if ( published?.equals( bytes ) ) {
			claimPublicFile( tile.targetPath );
			return;
		}
		await writeIntoPublicTree( tile.targetPath, bytes );
	} );

	await buildMissionDungeonMinimapManifest( tiles, options );

	return tiles;
}

// The retail archive, not successful downloads or converted output, defines
// intentional absence. Refuse incomplete conversion before publishing coverage.
export async function retailMinimapArt( tiles, tree = buildGameTree() ) {
	const native = new Set();
	let retailCount = 0;
	for ( const directory of MISSION_MINIMAP_SOURCE_DIRECTORIES ) {
		const folder = `Media/${directory}`;
		for ( const file of (await tree.files( folder )).filter( name => /\.ddj$/i.test( name ) ) ) {
			retailCount++;
			native.add(
				`/assets/images/Media_extracted/${directory}/${
					file.slice( folder.length + 1 ).replace( /\.ddj$/i, "" )
				}`
					.toLowerCase()
			);
		}
	}
	// The retail inventory compares names without their file type.
	const converted = new Map(
		tiles.map( tile => [ tile.publicPath.replace( /\.[a-z]+$/i, "" ).toLowerCase(), tile ] )
	);
	// Two retail names that differ only in case would publish one tile.
	if ( !native.size || native.size !== retailCount ) throw Error( "Invalid retail minimap artwork inventory" );
	for ( const base of native ) {
		if ( !converted.has( base ) ) throw Error( "Retail minimap conversion missing: " + base );
	}
	for ( const base of converted.keys() ) {
		if ( !native.has( base ) ) throw Error( "Minimap conversion has no retail source: " + base );
	}
	return [ ...converted.values() ].map( tile => tile.publicPath ).sort();
}

export function missionMinimapTilePublicPath( sectorX, sectorY ) {
	return `/assets/images/Media_extracted/minimap/${missionMinimapTileFileName( sectorX, sectorY )}`;
}

export function missionDungeonMinimapTilePublicPath( directory, prefix, sectorX, sectorY ) {
	return `/assets/images/Media_extracted/minimap_d/${directory}/${prefix}_${sectorX}x${sectorY}.png`;
}

export function buildMissionMinimapTileGrid( regionId, radius = 1 ) {
	const centerX = regionId & 0xff;
	const centerY = (regionId >> 8) & 0xff;
	const tiles = [];

	for ( let offsetY = -radius; offsetY <= radius; offsetY += 1 ) {
		for ( let offsetX = -radius; offsetX <= radius; offsetX += 1 ) {
			const sectorX = centerX + offsetX;
			const sectorY = centerY + offsetY;
			tiles.push( {
				sectorX,
				sectorY,
				offsetX,
				offsetY,
				fileName: missionMinimapTileFileName( sectorX, sectorY ),
				publicPath: missionMinimapTilePublicPath( sectorX, sectorY )
			} );
		}
	}

	return tiles;
}

export function buildMissionDungeonMinimapTileGrid( selection, position, radius = 1 ) {
	const gridX = Math.floor( position.x / 1920 );
	const gridY = Math.floor( position.z / 1920 );
	const centerX = gridX + 0x80;
	const centerY = gridY + 0x80;
	const availableTiles = selection?.tiles ? new Set( selection.tiles ) : null;
	const tiles = [];

	for ( let offsetY = -radius; offsetY <= radius; offsetY += 1 ) {
		for ( let offsetX = -radius; offsetX <= radius; offsetX += 1 ) {
			const sectorX = centerX + offsetX;
			const sectorY = centerY + offsetY;
			const key = `${sectorX}x${sectorY}`;
			const hasTile = Boolean( selection?.directory && selection?.prefix ) &&
				(!availableTiles || availableTiles.has( key ));
			tiles.push( {
				sectorX,
				sectorY,
				offsetX,
				offsetY,
				fileName: hasTile ? `${selection.prefix}_${key}.png` : undefined,
				publicPath: hasTile ?
					missionDungeonMinimapTilePublicPath( selection.directory, selection.prefix, sectorX, sectorY ) :
					undefined
			} );
		}
	}

	return tiles;
}

function missionMinimapTileFileName( sectorX, sectorY ) {
	return `${sectorX}x${sectorY}.png`;
}

async function listConvertedMinimapImages( directoryName ) {
	const tree = buildGameTree();
	const folder = `Media/${directoryName}`;
	const publicDirectory = `/assets/images/Media_extracted/${directoryName}`;
	const entries = (await tree.files( folder ).catch( () => [] )).filter( name => /\.ddj$/i.test( name ) );
	if ( entries.length === 0 && directoryName === "minimap" ) {
		throw new Error( `The archives hold no minimap images under ${folder}` );
	}
	return mapWithConcurrency( entries, 32, async ( gamePath ) => {
		const relativePath = gamePath.slice( folder.length + 1 ).replace( /\.ddj$/i, ".png" );
		const ddj = await tree.read( gamePath );
		const block = probeBlockDdsPayload( ddj.subarray( DDJ_HEADER_BYTES ) ) === "dxt1";
		const publishedPath = relativePath.replace( /\.png$/i, NATIVE_IMAGE_SUFFIX );
		const parsedNormalTile = directoryName === "minimap" ? parseMissionMinimapTileName( relativePath ) : undefined;
		const parsedDungeonTile = directoryName === "minimap_d" ?
			parseMissionDungeonMinimapTileName( relativePath ) :
			undefined;
		return {
			directoryName,
			gamePath,
			block,
			targetPath: path.join( imagePublicRoot, "Media_extracted", directoryName, publishedPath ),
			fileName: path.basename( relativePath ),
			relativePath,
			publicPath: `${publicDirectory}/${publishedPath}`,
			...parsedNormalTile,
			...parsedDungeonTile
		};
	} );
}

/*
================
buildMissionDungeonMinimapManifest

The manifest: every dungeoninfo admission row with the sector the client
asks by (0x8000 | the row's dungeon), the DOF's room labels, and the
floor labels that have retail art. Each row's DOF is read through the
game tree, which folds a mixed-case authored name as the client does.
================
*/
export async function buildMissionDungeonMinimapManifest( tiles, options = {} ) {
	const manifestPath = options.dungeonMinimapManifestPath ??
		path.join( publicRoot, MISSION_DUNGEON_MINIMAP_MANIFEST_PUBLIC_PATH.replace( /^\//, "" ) );
	const artPrefixes = buildDungeonArtPrefixIndex( tiles );
	const dungeonInfoRows = await readDungeonInfoRows();
	const dungeons = [];

	for ( const row of dungeonInfoRows ) {
		// The table names the DOF with its authored case (`Dungeon\Property\
		// flame\flame.dof`); the game tree folds it as the client does
		// (#4890). The DOF parser itself tolerates a missing file.
		const dofPath = dofGamePath( row.dofName );
		const floorLabels = await readDofFloorLabels( dofPath );
		const roomLabels = await readDofRoomLabels( dofPath );
		const floors = floorLabels
			.map( ( label, floorIndex ) => {
				const normalizedLabel = label.trim().toLowerCase();
				const art = artPrefixes.get( normalizedLabel );
				if ( !normalizedLabel || !art ) {
					return null;
				}
				return {
					floorIndex,
					floorLabel: label,
					directory: art.directory,
					prefix: art.prefix,
					tileCount: art.tiles.length,
					bounds: art.bounds,
					tiles: art.tiles
				};
			} )
			.filter( Boolean );

		dungeons.push( {
			regionId: row.regionId,
			sectorId: row.regionId | 0x8000,
			regionHex: toHex16( row.regionId ),
			sectorHex: toHex16( row.regionId | 0x8000 ),
			dofName: row.dofName,
			rooms: roomLabels,
			floors
		} );
	}

	const manifest = {
		format: MISSION_DUNGEON_MINIMAP_MANIFEST_FORMAT,
		version: MISSION_DUNGEON_MINIMAP_MANIFEST_VERSION,
		publicPath: MISSION_DUNGEON_MINIMAP_MANIFEST_PUBLIC_PATH,
		source: {
			dungeonInfoPath: DUNGEON_INFO_PATH,
			minimapDirectory: "Media_extracted/minimap_d"
		},
		dungeons,
		tilePaths: await retailMinimapArt( tiles, options.minimapSourceRoot ),
		artSets: [ ...artPrefixes.values() ].map( ( art ) => ({
			directory: art.directory,
			prefix: art.prefix,
			tileCount: art.tiles.length,
			bounds: art.bounds,
			tiles: art.tiles
		}) )
	};

	await writeJsonIfChanged( manifestPath, manifest );
	return manifest;
}

function buildDungeonArtPrefixIndex( tiles ) {
	const groups = new Map();
	for ( const tile of tiles ) {
		if ( tile.directoryName !== "minimap_d" || !tile.dungeonDirectory || !tile.dungeonPrefix ) {
			continue;
		}
		const key = tile.dungeonPrefix.toLowerCase();
		const group = groups.get( key ) ?? {
			directory: tile.dungeonDirectory.toLowerCase(),
			prefix: tile.dungeonPrefix.toLowerCase(),
			coordinates: []
		};
		group.coordinates.push( { x: tile.dungeonTileX, y: tile.dungeonTileY } );
		groups.set( key, group );
	}

	const output = new Map();
	for ( const [key, group] of groups ) {
		const tiles = uniqueStrings( group.coordinates.map( ( coord ) => `${coord.x}x${coord.y}` ) ).sort(
			compareTileKeys
		);
		output.set( key, {
			directory: group.directory,
			prefix: group.prefix,
			tiles,
			bounds: boundsForTileKeys( tiles )
		} );
	}
	return output;
}

export function dofGamePath( dofName ) {
	return [ DOF_FOLDER, ...dofName.split( DOF_NAME_SEPARATORS ) ].join( "/" );
}

export async function readDofFloorLabels( gamePath ) {
	return (await readDofLabels( gamePath )).floors;
}

export async function readDofRoomLabels( gamePath ) {
	return (await readDofLabels( gamePath )).rooms;
}

/*
================
readDofLabels

The DOF label section (header offset at 0x1C) holds the room-name
symbols first, then the floor-name symbols: the two name vectors
CObj_GetDungeonRoomName (865690) and CObj_GetDungeonFloorName
(8656E0) index on the dungeon object.
================
*/
async function readDofLabels( gamePath ) {
	const tree = buildGameTree();
	if ( !tree.exists( gamePath ) ) {
		return { rooms: [], floors: [] };
	}
	const bytes = tree.read( gamePath );

	if ( bytes.subarray( 0, 12 ).toString( "latin1" ) !== "JMXVDOF 0101" ) {
		return { rooms: [], floors: [] };
	}

	const labelOffset = bytes.readUInt32LE( 0x1c );
	if ( labelOffset <= 0 || labelOffset >= bytes.byteLength ) {
		return { rooms: [], floors: [] };
	}

	let offset = labelOffset;
	const readU32 = () => {
		const value = bytes.readUInt32LE( offset );
		offset += 4;
		return value;
	};
	const readString = () => {
		const length = readU32();
		const value = decodeJmxText( bytes.subarray( offset, offset + length ) );
		offset += length;
		return value;
	};

	const roomCount = readU32();
	const rooms = [];
	for ( let index = 0; index < roomCount; index += 1 ) {
		rooms.push( readString() );
	}
	const floorCount = readU32();
	const floors = [];
	for ( let index = 0; index < floorCount; index += 1 ) {
		floors.push( readString() );
	}
	return { rooms, floors };
}

function parseMissionMinimapTileName( relativePath ) {
	const match = relativePath.match( /^(\d+)x(\d+)\.png$/i );
	if ( !match ) {
		return undefined;
	}

	return {
		sectorX: Number.parseInt( match[1], 10 ),
		sectorY: Number.parseInt( match[2], 10 )
	};
}

function parseMissionDungeonMinimapTileName( relativePath ) {
	const match = relativePath.match( /^([^/]+)\/(.+)_(-?\d+)x(-?\d+)\.png$/i );
	if ( !match ) {
		return undefined;
	}

	return {
		dungeonDirectory: match[1],
		dungeonPrefix: match[2],
		dungeonTileX: Number.parseInt( match[3], 10 ),
		dungeonTileY: Number.parseInt( match[4], 10 )
	};
}

function boundsForTileKeys( tileKeys ) {
	const coords = tileKeys.map( ( key ) => {
		const [x, y] = key.split( "x" ).map( ( part ) => Number.parseInt( part, 10 ) );
		return { x, y };
	} );
	return {
		minX: Math.min( ...coords.map( ( coord ) => coord.x ) ),
		maxX: Math.max( ...coords.map( ( coord ) => coord.x ) ),
		minY: Math.min( ...coords.map( ( coord ) => coord.y ) ),
		maxY: Math.max( ...coords.map( ( coord ) => coord.y ) )
	};
}

function compareTileKeys( left, right ) {
	const [leftX, leftY] = left.split( "x" ).map( ( part ) => Number.parseInt( part, 10 ) );
	const [rightX, rightY] = right.split( "x" ).map( ( part ) => Number.parseInt( part, 10 ) );
	return leftX - rightX || leftY - rightY;
}
