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

import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { copyIntoPublicTree } from "../../shared/publicWrite.mjs";
import { claimPublicFile } from "../../shared/publicationLedger.mjs";
import path from "node:path";
import { extractedRoot, imagePublicRoot, imageSourceRoot, publicRoot, toHex16 } from "../paths.mjs";
import { uniqueStrings } from "../../shared/collections.mjs";
import { mapWithConcurrency } from "../../shared/asyncUtils.mjs";
import { listFiles } from "../../shared/fsUtils.mjs";
import { decodeJmxText } from "../../shared/jmxBinaryReader.mjs";
import { writeJsonIfChanged } from "../../shared/jsonOut.mjs";
import { readDungeonInfoRows } from "./dungeonInfo.mjs";
import { authoredBlockContainer, probeBlockTextureFile, writeAuthoredBlockContainer } from "./blockTextures.mjs";
import { compareText } from "../../shared/textOrder.mjs";
import { resolveOnDiskPath } from "../io.mjs";

const MISSION_MINIMAP_SOURCE_DIRECTORIES = [ "minimap", "minimap_d" ];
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
	// caches. A block-compressed retail DDJ (DXT1, 3326 of 3331) ships its own
	// blocks as an NTX1 .texture, bit-exact with the PNG the converter decoded
	// from it and a third of its size; the rest keep the converted PNG.
	await mapWithConcurrency( tiles, 16, async ( tile ) => {
		if ( tile.ddjPath ) {
			// Fresh only when the published bytes are exactly what this code
			// makes from the DDJ, so a container change republishes every tile.
			const source = await readFile( tile.ddjPath );
			const published = await readFile( tile.targetPath ).catch( () => null );
			if ( published?.equals( authoredBlockContainer( source, tile.ddjPath ) ) ) {
				claimPublicFile( tile.targetPath );
				return;
			}
			await writeAuthoredBlockContainer( source, tile.ddjPath, tile.targetPath );
			return;
		}
		if ( await copyTargetIsFresh( tile.sourcePath, tile.targetPath ) ) {
			// A fresh tile is kept, and still this build's output.
			claimPublicFile( tile.targetPath );
			return;
		}
		await copyIntoPublicTree( tile.sourcePath, tile.targetPath );
	} );

	await buildMissionDungeonMinimapManifest( tiles, options );

	return tiles;
}

// The retail archive, not successful downloads or converted output, defines
// intentional absence. Refuse incomplete conversion before publishing coverage.
export async function retailMinimapArt( tiles, sourceRoot = path.join( extractedRoot, "Media_extracted" ) ) {
	const native = new Set();
	let retailCount = 0;
	for ( const directory of MISSION_MINIMAP_SOURCE_DIRECTORIES ) {
		const root = path.join( sourceRoot, directory );
		const files = await listFiles( root, { extensions: [ ".ddj" ], missing: "throw", sort: true } );
		for ( const file of files ) {
			retailCount++;
			native.add(
				`/assets/images/Media_extracted/${directory}/${
					path.relative( root, file ).replaceAll( "\\", "/" ).replace( /\.ddj$/i, "" )
				}`.toLowerCase()
			);
		}
	}
	// A tile ships as .texture or .png; the retail inventory compares bases.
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

async function copyTargetIsFresh( sourcePath, targetPath ) {
	try {
		const [sourceStat, targetStat] = await Promise.all( [ stat( sourcePath ), stat( targetPath ) ] );
		return targetStat.size === sourceStat.size && targetStat.mtimeMs >= sourceStat.mtimeMs;
	} catch {
		return false;
	}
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
	const sourceRoot = path.join( imageSourceRoot, "Media_extracted", directoryName );
	const publicDirectory = `/assets/images/Media_extracted/${directoryName}`;
	const entries = await listFiles( sourceRoot, {
		extensions: [ ".png" ],
		missing: "empty",
		sort: true
	} );

	if ( entries.length === 0 && directoryName === "minimap" ) {
		throw new Error( `Missing converted minimap images under ${sourceRoot}; run the DDJ image conversion first.` );
	}

	const ddjRoot = path.join( extractedRoot, "Media_extracted", directoryName );
	return mapWithConcurrency( entries, 32, async ( sourcePath ) => {
		const relativePath = path.relative( sourceRoot, sourcePath ).replaceAll( "\\", "/" );
		const ddjPath = path.join( ddjRoot, relativePath.replace( /\.png$/i, ".ddj" ) );
		const block = await probeBlockTextureFile( ddjPath ) === "dxt1";
		const publishedPath = block ? relativePath.replace( /\.png$/i, ".texture" ) : relativePath;
		const publicPath = `${publicDirectory}/${publishedPath}`;
		const parsedNormalTile = directoryName === "minimap" ? parseMissionMinimapTileName( relativePath ) : undefined;
		const parsedDungeonTile = directoryName === "minimap_d" ?
			parseMissionDungeonMinimapTileName( relativePath ) :
			undefined;
		return {
			directoryName,
			sourcePath,
			targetPath: path.join( imagePublicRoot, "Media_extracted", directoryName, publishedPath ),
			ddjPath: block ? ddjPath : undefined,
			fileName: path.basename( relativePath ),
			relativePath,
			publicPath,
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
floor labels that have retail art. Each row's DOF is resolved to the
file system's spelling first (see resolveOnDiskPath), so a mixed-case
authored name still finds the folded staged file.
================
*/
export async function buildMissionDungeonMinimapManifest( tiles, options = {} ) {
	const manifestPath = options.dungeonMinimapManifestPath ??
		path.join( publicRoot, MISSION_DUNGEON_MINIMAP_MANIFEST_PUBLIC_PATH.replace( /^\//, "" ) );
	const dungeonInfoPath = options.dungeonInfoPath ??
		path.join( extractedRoot, "Data_extracted", "dungeon", "dungeoninfo.txt" );
	const dofRoot = options.dofRoot ?? path.join( extractedRoot, "Data_extracted" );
	const artPrefixes = buildDungeonArtPrefixIndex( tiles );
	const dungeonInfoRows = await readDungeonInfoRows( dungeonInfoPath );
	const dungeons = [];

	for ( const row of dungeonInfoRows ) {
		// The table names the DOF with its authored case (`Dungeon\Property\
		// flame\flame.dof`) while the extracted tree keeps the folded form, so
		// probe the on-disk spelling: a case-sensitive file system otherwise
		// reads nothing and the dungeon ships without its floor and room
		// labels (#4890). The DOF parser itself tolerates a missing file.
		const dofPath = await resolveOnDiskPath( resolveDofPath( dofRoot, row.dofName ) );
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
			dungeonInfoPath: path.relative( extractedRoot, dungeonInfoPath ).replaceAll( "\\", "/" ),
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

function resolveDofPath( root, dofName ) {
	const normalized = dofName.replaceAll( "\\", path.sep ).replaceAll( "/", path.sep );
	return path.join( root, normalized );
}

export async function readDofFloorLabels( filePath ) {
	return (await readDofLabels( filePath )).floors;
}

export async function readDofRoomLabels( filePath ) {
	return (await readDofLabels( filePath )).rooms;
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
async function readDofLabels( filePath ) {
	let bytes;
	try {
		bytes = await readFile( filePath );
	} catch ( error ) {
		if ( error?.code === "ENOENT" ) {
			return { rooms: [], floors: [] };
		}
		throw error;
	}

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
