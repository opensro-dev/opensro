/*
===========================================================================

collection-book.ts - the Collection Book's data and model (v1.188 port)

#4898: the published catalogue (assets/data/collection-book.json, staged
by scripts/content/temple_talisman_import.py under SRO_CAP110_TEMPLE) names the
four themes and the 32 talismans read from the v1.696 client's
collectionbook_theme.txt and collectionbook_item.txt, which the VSRO
1.188 client carries identically (research/findings/
forgotten-world-collection-book-v1188.md, sections 1 and 3). This module
decodes it and joins it with the snapshot's masks into what the window
draws: per theme its name and description keys, its slots with codename,
big icon, story key and registered flag, its count of `completeNum` and
whether the theme is accomplished (only at the full count, section 4).

The catalogue is optional, like the renewal mall's: a build whose import
never ran leaves it absent, the window is not offered and the rest of
the HUD is unaffected.

===========================================================================
*/
import type {
	CollectionBookCatalog,
	CollectionBookItem,
	CollectionBookModel,
	CollectionBookSlotModel,
	CollectionBookTheme,
	CollectionBookThemeModel,
	CollectionBookThemeState
} from "@/engine/contracts/collection-book";
import {
	collectionBookRegisteredCount,
	collectionBookSlotRegistered
} from "@/engine/foundation/gameplay/collection-book";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";

export const COLLECTION_BOOK_CATALOG = "/assets/data/collection-book.json";
export const COLLECTION_BOOK_FORMAT = "opensro-collection-book-v1";
// A theme's mask is one dword; a slot never passes the native bit test's
// bound (finding section 1).
const COLLECTION_BOOK_SLOTS_MAX = 32;

/*
================
decodeCollectionBookCatalog

The published catalogue, refused unless it is self-consistent: every
theme names its slots and every slot names a theme the file holds. A
slot past its theme's completeNum, a repeated codename or a second item
in one slot is a broken import, never a gap the window could show.
================
*/
export function decodeCollectionBookCatalog( value: unknown ): CollectionBookCatalog {
	const record = ( v: unknown ): v is Record<string, unknown> =>
		typeof v === "object" && v !== null && !Array.isArray( v );
	const string = ( v: unknown ): string => {
		if ( typeof v !== "string" || v === "" ) throw Error( "Invalid collection book catalogue text" );
		return v;
	};
	const count = ( v: unknown, low: number, high: number ): number => {
		if ( typeof v !== "number" || !Number.isInteger( v ) || v < low || v > high ) {
			throw Error( "Invalid collection book catalogue number" );
		}
		return v;
	};
	if ( !record( value ) || value.format !== COLLECTION_BOOK_FORMAT ) throw Error( "Not a collection book catalogue" );
	const imageRoot = string( value.imageRoot );
	if ( !imageRoot.endsWith( "/" ) ) throw Error( "Invalid collection book image root" );
	if ( !Array.isArray( value.themes ) || !value.themes.length ) throw Error( "Invalid collection book themes" );
	const themes: CollectionBookTheme[] = [];
	const byId = new Map<number, CollectionBookTheme>();
	for ( const raw of value.themes ) {
		if ( !record( raw ) ) throw Error( "Invalid collection book theme" );
		const theme: CollectionBookTheme = {
			id: count( raw.id, 1, 0xffffffff ),
			codeName: string( raw.codeName ),
			nameKey: string( raw.nameKey ),
			descKey: string( raw.descKey ),
			completeNum: count( raw.completeNum, 1, COLLECTION_BOOK_SLOTS_MAX )
		};
		if ( byId.has( theme.id ) ) throw Error( "Duplicate collection book theme " + theme.id );
		byId.set( theme.id, theme );
		themes.push( theme );
	}
	if ( !Array.isArray( value.items ) ) throw Error( "Invalid collection book items" );
	const items: CollectionBookItem[] = [];
	const slots = new Set<string>();
	const codenames = new Set<string>();
	for ( const raw of value.items ) {
		if ( !record( raw ) ) throw Error( "Invalid collection book item" );
		const theme = byId.get( count( raw.themeId, 1, 0xffffffff ) );
		if ( !theme ) throw Error( "Collection book item names no theme" );
		const item: CollectionBookItem = {
			codeName: string( raw.codeName ),
			themeId: theme.id,
			slot: count( raw.slot, 1, theme.completeNum ),
			storyKey: string( raw.storyKey ),
			bigIcon: string( raw.bigIcon )
		};
		const slotKey = item.themeId + ":" + item.slot;
		if ( slots.has( slotKey ) ) throw Error( "Duplicate collection book slot " + slotKey );
		if ( codenames.has( item.codeName ) ) throw Error( "Duplicate collection book item " + item.codeName );
		slots.add( slotKey );
		codenames.add( item.codeName );
		items.push( item );
	}
	for ( const theme of themes ) {
		for ( let slot = 1; slot <= theme.completeNum; slot++ ) {
			if ( !slots.has( theme.id + ":" + slot ) ) {
				throw Error( `Collection book theme ${theme.id} has no item in slot ${slot}` );
			}
		}
	}
	return { format: COLLECTION_BOOK_FORMAT, imageRoot, underbarIcon: string( value.underbarIcon ), themes, items };
}

/*
================
optionalCollectionBookCatalog

The HUD's reading of the published file. A missing or undecodable
catalogue (an import that never ran, or a stale one) leaves the book
window unoffered and is reported once, never a failed game load - the
renewal mall's rule.
================
*/
export function optionalCollectionBookCatalog( raw: unknown ): CollectionBookCatalog | null {
	try {
		return decodeCollectionBookCatalog( raw );
	} catch ( error ) {
		console.warn( "collection book catalogue ignored; the shard's book window stays closed:", error );
		return null;
	}
}

/*
================
collectionBookImagePath

A catalogue picture's public path: the import publishes every .ddj below
`imageRoot` as a PNG, the big icons and the underbar marker alike.
================
*/
export function collectionBookImagePath( catalog: CollectionBookCatalog, path: string ): string {
	if ( !path ) return "";
	const cleaned = path.replaceAll( "\\", "/" ).replace( /^\/+/, "" ).replace( /\.ddj$/i, "" );
	return nativeImage( "Media/" + cleaned + ".ddj" );
}

/*
================
collectionBookModel

The catalogue joined with the snapshot: every catalogue theme in file
order, its slots filled from the items and lit from its mask. A snapshot
theme the catalogue does not name is ignored (the native load skips an
unknown theme, finding section 3).
================
*/
export function collectionBookModel(
	catalog: CollectionBookCatalog,
	masks: readonly CollectionBookThemeState[]
): CollectionBookModel {
	const masksByTheme = new Map<number, number>();
	for ( const theme of masks ) masksByTheme.set( theme.themeId, theme.mask );
	const themes = catalog.themes.map( theme => {
		const mask = masksByTheme.get( theme.id ) ?? 0;
		const slots: CollectionBookSlotModel[] = catalog.items
			.filter( item => item.themeId === theme.id )
			.sort( ( a, b ) => a.slot - b.slot )
			.map( item => ({
				slot: item.slot,
				codeName: item.codeName,
				// The later client's item rows name their display text
				// SN_<codename> (itemdata_* column 5); the collection tables
				// carry no name column of their own.
				nameKey: "SN_" + item.codeName,
				storyKey: item.storyKey,
				icon: collectionBookImagePath( catalog, item.bigIcon ),
				registered: collectionBookSlotRegistered( mask, item.slot )
			}) );
		const registered = collectionBookRegisteredCount( mask, theme.completeNum );
		return {
			id: theme.id,
			codeName: theme.codeName,
			nameKey: theme.nameKey,
			descKey: theme.descKey,
			completeNum: theme.completeNum,
			count: registered,
			accomplished: registered === theme.completeNum,
			slots
		};
	} );
	return { themes };
}

/*
================
collectionBookTheme

One theme of the model by id, or null when the catalogue lacks it.
================
*/
export function collectionBookTheme(
	model: CollectionBookModel | null,
	themeId: number
): CollectionBookThemeModel | null {
	return model?.themes.find( theme => theme.id === themeId ) ?? null;
}
