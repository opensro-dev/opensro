import type { PackEntry, PackDescriptor } from "../internal/pack-contract";
import { viewOf } from "@/engine/foundation/binary/byte-view";
// The pack layout version (scripts/build/shared/packFormat.mjs).
export const PACK_MAGIC = "SROPACK2", PACK_VERSION = 2;
// The pack index versions admitted (packFormat.mjs ASSET_PACK_INDEX_VERSIONS):
// 3 may carry aliases, paths served by another member of the same group.
const PACK_INDEX_VERSIONS: readonly number[] = [ 2, 3 ];
export function createPackIndex() {
	const object = ( v: unknown ): Record<string, unknown> => {
		if ( !v || typeof v !== "object" || Array.isArray( v ) ) throw new Error( "Invalid pack object" );
		return v as Record<string, unknown>;
	};
	const array = ( v: unknown ): unknown[] => {
		if ( !Array.isArray( v ) ) throw new Error( "Invalid pack list" );
		return v;
	};
	const integer = ( v: unknown ): number => {
		if ( typeof v !== "number" || !Number.isSafeInteger( v ) || v < 0 ) throw new Error( "Invalid pack integer" );
		return v;
	};
	const text = ( v: unknown ): string => {
		if ( typeof v !== "string" || !v ) throw new Error( "Invalid pack string" );
		return v;
	};
	// A pack index is admitted under one published root: /assets for the
	// default set, /hd for the HD set (#2061). The root is part of the
	// admission rule, never inferred from a path the index itself names.
	function path( v: unknown, root: string ): string {
		const s = text( v ).toLowerCase();
		if (
			!s.startsWith( root + "/" ) || s.includes( "\\" ) || s.includes( "%" ) || s.includes( "?" ) ||
			s.includes( "#" ) || /\/\.{1,2}(?:\/|$)/.test( s )
		) throw new Error( "Invalid asset path" );
		return s;
	}
	function hash( v: unknown ): string {
		const s = text( v ).toLowerCase();
		if ( !/^[a-f0-9]{64}$/.test( s ) ) throw new Error( "Invalid pack digest" );
		return s;
	}
	function entry( value: unknown, packPath: string, root: string ): PackEntry {
		const v = object( value ), length = integer( v.length );
		const storage = v.stored === undefined ? undefined : stored( v.stored, length );
		const item: PackEntry = {
			publicPath: text( v.path ),
			path: path( v.path, root ),
			packPath,
			offset: integer( v.offset ),
			length,
			mime: text( v.mime ),
			sha256: hash( v.sha256 ),
			span: storage?.length ?? length
		};
		if ( storage ) item.stored = storage;
		if ( v.animationSources !== undefined && v.animationDigest === v.sha256 ) {
			item.animationSources = array( v.animationSources ).map( text );
		}
		return item;
	}
	// SROPACK2 (scripts/build/shared/packFormat.mjs): a member stored compressed occupies stored.length
	// bytes at its offset and decodes to length bytes; anything that does not save bytes is invalid.
	function stored( value: unknown, length: number ): NonNullable<PackEntry["stored"]> {
		const v = object( value ), n = integer( v.length );
		if ( v.encoding !== "gzip" || n < 1 || n >= length || Object.keys( v ).length !== 2 ) {
			throw Error( "Invalid stored pack member" );
		}
		return { length: n, encoding: "gzip" };
	}

	function ranges( entries: PackEntry[], capacity: number ) {
		let end = 0;
		for ( const e of [ ...entries ].sort( ( a, b ) => a.offset - b.offset ) ) {
			if ( e.offset < end || e.offset + e.span > capacity ) {
				throw new Error( "Overlapping or out-of-bounds asset range" );
			}
			end = e.offset + e.span;
		}
	}
	return {
		manifest( value: unknown, root = "/assets" ) {
			const v = object( value );
			if ( !PACK_INDEX_VERSIONS.includes( v.version as number ) ) throw new Error( "Unsupported pack manifest" );
			const packs = new Map<string, PackDescriptor>(),
				assets = new Map<string, PackEntry>(),
				groups = new Set<string>();
			for ( const raw of array( v.groups ) ) {
				const group = object( raw ), name = text( group.name );
				if ( groups.has( name ) ) throw new Error( "Duplicate pack group" );
				groups.add( name );
				let count = 0;
				for ( const rawPack of array( group.packs ) ) {
					const p = object( rawPack ), key = path( p.path, root );
					if ( !key.startsWith( root + "/packs/" ) || !key.endsWith( ".bin" ) || packs.has( key ) ) {
						throw new Error( "Invalid or duplicate pack identity" );
					}
					const bytes = integer( p.bytes ), assetCount = integer( p.assetCount );
					if ( bytes < 12 || bytes > (64 << 20) ) throw new Error( "Pack exceeds admission budget" );
					packs.set( key, {
						path: key,
						bytes,
						assetCount,
						sha256: hash( p.sha256 ),
						entries: [],
						...(typeof group.load === "string" ? { load: group.load } : {})
					} );
					count += assetCount;
				}
				if ( count !== integer( group.assetCount ) ) throw new Error( "Pack group count mismatch" );
			}
			for ( const raw of array( v.assets ) ) {
				// Exact hits already passed root validation in the pack table.
				// Retain that one canonical string across all of the pack's members.
				const row = object( raw ), name = text( row.packPath );
				const pack = packs.get( name ) ?? packs.get( path( name, root ) );
				if ( !pack ) throw new Error( "Missing pack or duplicate asset" );
				const e = entry( row, pack.path, root );
				if ( assets.has( e.path ) ) throw new Error( "Missing pack or duplicate asset" );
				assets.set( e.path, e );
				pack.entries.push( e );
			}
			for ( const pack of packs.values() ) {
				if ( pack.entries.length !== pack.assetCount ) throw new Error( "Pack entry count mismatch" );
				ranges( pack.entries, pack.bytes );
			}
			// An alias serves its member's bytes under its own path
			// (scripts/build/assetPackAliases.mjs). It names a member, never
			// another alias, and is no pack entry, so the counts and ranges
			// above stay the members' alone.
			const aliases = new Set<string>();
			for ( const raw of v.aliases === undefined ? [] : array( v.aliases ) ) {
				const row = object( raw ), key = path( row.path, root ), member = assets.get( path( row.of, root ) );
				if ( !member || aliases.has( member.path ) || assets.has( key ) ) {
					throw new Error( "Invalid or duplicate asset alias" );
				}
				aliases.add( key );
				assets.set( key, { ...member, path: key, publicPath: text( row.path ) } );
			}
			const animationManifests: PackEntry[] = [];
			for ( const asset of assets.values() ) {
				if ( /^\/assets\/world\/[^/]+\/animated-objects\.json(?:\.gz)?$/.test( asset.path ) ) {
					animationManifests.push( asset );
				}
			}
			const animations = animationManifests.every( e => e.animationSources !== undefined ) ?
				new Map<string, string[]>() :
				null;
			if ( animations ) {
				for ( const e of animationManifests ) {
					for ( const source of e.animationSources! ) {
						const key = source.toLowerCase(), rows = animations.get( key ) ?? [];
						if ( !rows.includes( e.publicPath ) ) rows.push( e.publicPath );
						animations.set( key, rows );
					}
				}
			}
			return {
				packs,
				assets,
				// The build's HD certification (#2800): the main index sets
				// hd when the published tree carries /hd/packs/manifest.json.
				hd: v.hd === true,
				animations,
				animationManifests: animationManifests.map( e => e.publicPath ),
				animationOrder: new Map( animationManifests.map( ( e, i ) => [ e.publicPath, i ] ) )
			};
		},
		header( bytes: Uint8Array, pack: PackDescriptor, partial = false ): number {
			if (
				(!partial && bytes.length !== pack.bytes) || bytes.length < 12 ||
				new TextDecoder().decode( bytes.subarray( 0, 8 ) ) !== PACK_MAGIC
			) throw new Error( "Invalid pack identity" );
			const start = 12 + viewOf( bytes ).getUint32( 8, true );
			if ( start > bytes.length ) throw new Error( "Truncated pack header" );
			const header = object(
				JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes.subarray( 12, start ) ) )
			);
			if ( header.format !== "sro-asset-pack" || header.version !== PACK_VERSION ) {
				throw new Error( "Unsupported pack header" );
			}
			// The header's members live under the same root its manifest
			// was admitted with: the pack's own path names it
			// (<root>/packs/<file>), and the manifest already held it to
			// that root, so the header cannot widen it.
			const files = array( header.files ).map( v =>
				entry( v, pack.path, pack.path.slice( 0, pack.path.indexOf( "/packs/" ) ) )
			);
			if ( files.length !== pack.assetCount ) throw new Error( "Pack header count mismatch" );
			if ( partial && bytes.length !== start ) throw new Error( "Invalid partial pack header" );
			const table = new Map<string, PackEntry>();
			for ( const e of files ) {
				if ( table.has( e.path ) ) throw new Error( "Duplicate pack header entry" );
				table.set( e.path, e );
			}
			ranges( files, pack.bytes - start );
			for ( const expected of pack.entries ) {
				const actual = table.get( expected.path );
				if (
					!actual || actual.offset !== expected.offset || actual.length !== expected.length ||
					actual.mime !== expected.mime || actual.sha256 !== expected.sha256 || actual.span !== expected.span
				) throw new Error( "Pack header disagrees with manifest" );
			}
			return start;
		}
	};
}
