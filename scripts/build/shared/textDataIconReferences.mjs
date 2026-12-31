/*
===========================================================================

textDataIconReferences.mjs - the icons the textdata rows name

Every icon path a shipped table names at a runtime-resolved column
(itemdata, refpackageitem, actionwnddata, skilldata, characterdata COS rows,
skill mastery and group, the fortress map), rooted under the native iconbase. The native client resolves these through the PK2 at draw or bind
time, so the resinfo pass never sees them; cifResources.mjs copies what
these name. Split from cifResources.mjs (#5535) when the package icons took
it past the size limit: reading which rows name an icon is one job, the
copy pass another.

===========================================================================
*/
import { normalizeAssetPath, readGameText, TEXTDATA_FOLDER } from "./resourceIo.mjs";
import { listGameTextDataShards } from "./textDataIo.mjs";
import {
	collectSkillGroupIconDdjReferencesFromRows,
	collectSkillMasteryIconDdjReferencesFromRows
} from "./skillPaneImageReferences.mjs";
import { loadQinShiTombSkillRows, qinshiTombCombatEnabled } from "./qinshiTomb.mjs";
import {
	fortressMapImageReferences,
	fortressStructures,
	readFortressMapSources
} from "../data/buildFortressMapAsset.mjs";

/*
================
collectItemDataIconDdjReferences

Wire-item icons, data-driven: every icon the extracted itemdata rows can
reference - the FIRST .ddj column per row (referenceData.mjs reads the
same field), rooted under the native `icon\` base exactly like the wire
snapshot emitters (`icon\${row.icon}`). The native client resolves any of
these through the PK2 at draw time, so the browser build publishes them
all instead of the hand-carried starter subset in
runtimeCifImageReferences; referenced icons whose DDJ never shipped in
this Media.pk2 stay absent and ride the native icon_default fallback
(CIFSlotWithHelp_SetSpritePathWithFallback), same as retail, except the
named stand-ins of ITEM_ICON_SUBSTITUTES (#2790).
================
*/
export async function collectItemDataIconDdjReferences() {
	return collectFirstDdjIcons( /^itemdata.*\.txt$/i );
}

/*
================
collectPackageItemIconDdjReferences

Item Mall package icons: the mall's slots draw a package's own icon
(CIFSlotWithHelpForPackage; ui.ts names the package's icon), which
refpackageitem names apart from its item's. A package whose icon no
itemdata row shares was never published, so the mall drew icon_default
for it (#5535: the 20% damage scrolls).
================
*/
export async function collectPackageItemIconDdjReferences() {
	return collectFirstDdjIcons( /^refpackageitem\.txt$/i );
}

/*
================
collectCraftRecipeIconDdjReferences

What the Craft window shows for a recipe that makes one of several items
(#4575): a picture of the recipe's own that no itemdata row shares. A build
without recipes has no such table.
================
*/
export async function collectCraftRecipeIconDdjReferences() {
	return collectFirstDdjIcons( /^refalchemy_mk_recipedata\.txt$/i );
}

/*
================
collectFirstDdjIcons

The first .ddj column of every row of the textdata shards a pattern
names, rooted under the native icon\ base (referenceData.mjs reads the
same field).
================
*/
export async function collectFirstDdjIcons( shardPattern ) {
	const iconPaths = new Set();
	for ( const fileName of listGameTextDataShards( TEXTDATA_FOLDER, shardPattern ) ) {
		const raw = await readGameText( `${TEXTDATA_FOLDER}/${fileName}` );
		for ( const icon of firstDdjIcons( raw ) ) iconPaths.add( icon );
	}
	return [ ...iconPaths ].sort();
}

/*
================
firstDdjIcons

The "icon/<path>" of the first .ddj field of each data row of one table's
text; comments and blank lines name none.
================
*/
export function firstDdjIcons( raw ) {
	const icons = [];
	for ( const line of raw.split( /\r?\n/ ) ) {
		if ( !line || line.startsWith( "//" ) ) continue;
		const icon = line.split( "\t" ).find( ( field ) => /\.ddj$/i.test( field.trim() ) );
		if ( icon ) icons.push( `icon/${normalizeAssetPath( icon.trim() )}` );
	}
	return icons;
}

/*
================
collectActionWndDataIconDdjReferences

CIFAction record icons, data-driven: the icon .ddj column of every
actionwnddata.txt record (the 0xcec870 action-data table the REAL
CIFAction_OnCreate folds over). Natively these are runtime
references the record loader resolves through the PK2 at
SetupActionButton time, so the resinfo copy pass never sees them
(ifaction.txt authors every slot with DDJ="") - publish them from the
same shipped table the bridge record seed consumes. The commented-out
record rows (// prefix, e.g. 1005 autotarget) are skipped exactly like
the native parser skips them.
================
*/
export async function collectActionWndDataIconDdjReferences() {
	const iconPaths = new Set();
	const raw = await readGameText( `${TEXTDATA_FOLDER}/actionwnddata.txt` );
	for ( const line of raw.split( /\r?\n/ ) ) {
		if ( !line.trim() || line.trimStart().startsWith( "//" ) ) {
			continue;
		}
		const icon = line.split( "\t" ).find( ( field ) => /\.ddj$/i.test( field.trim() ) );
		if ( icon ) {
			// Unlike itemdata rows, the actionwnddata icon column already carries
			// the native icon\ root (icon\action\...).
			iconPaths.add( normalizeAssetPath( icon.trim() ) );
		}
	}
	return [ ...iconPaths ].sort();
}

/*
================
collectSkillDataIconDdjReferences

CIFSkillSlot icons, data-driven: the UI icon-path column (source column
61 -> CSkillData GetData()+0x108, the exact column buildSkillDataAsset.mjs
ships) of every skilldata_*.txt record. Natively the slot bind CIFSkillSlot_BindSkill
(@0x005891ca) assigns that path onto the slot's icon child and the sprite
loader resolves it through the PK2 under the icon\ root, lowercased by the
parse (RefData_AssignResourceStringA flag 1 @0x007f97e2) - publish every icon the shipped
rows can reference instead of a hand-carried subset. Icons whose DDJ never
shipped in this Media.pk2 (four europe *_base.ddj) stay absent and ride
the native icon_default fallback, same as retail.

(Plain block comment, not JSDoc: the checkJs parser reads the @0x...
native offsets above as malformed JSDoc tags - TS1003.)
================
*/
export async function collectSkillDataIconDdjReferences() {
	const iconPaths = new Set();
	for ( const fileName of listGameTextDataShards( TEXTDATA_FOLDER, /^skilldata_.*\.txt$/i ) ) {
		const raw = await readGameText( `${TEXTDATA_FOLDER}/${fileName}` );
		for ( const line of raw.split( /\r?\n/ ) ) {
			if ( !line || line.startsWith( "//" ) ) {
				continue;
			}
			const icon = line.split( "\t" )[61]?.trim().toLowerCase();
			if ( icon && icon.endsWith( ".ddj" ) ) {
				iconPaths.add( `icon/${normalizeAssetPath( icon )}` );
			}
		}
	}
	// Port-only, not native: with SRO_QINSHI_TOMB on, the server skill
	// overlay's icons ship too (the trap buff/debuff DDJs exist in this
	// Media.pk2; only the table rows were missing).
	if ( qinshiTombCombatEnabled() ) {
		for ( const cols of loadQinShiTombSkillRows().rows ) {
			const icon = cols[61]?.trim().toLowerCase();
			if ( icon && icon.endsWith( ".ddj" ) ) {
				iconPaths.add( `icon/${normalizeAssetPath( icon )}` );
			}
		}
	}
	return [ ...iconPaths ].sort();
}

/*
================
collectFortressMapImageDdjReferences

The fortress map's structure markers (CIFWorldMap_RefreshFortressOverlays
57E250): every structure icon with its "_d" and "_r" variants, resolved
under icon\ at refresh time, and the barricade zones' gate.ddj.
================
*/
export async function collectFortressMapImageDdjReferences() {
	const sources = await readFortressMapSources();
	return fortressMapImageReferences( fortressStructures( sources.characterRows, sources.upgradeRows ) );
}

/*
================
collectCosCharacterIconDdjReferences

COS character icons, data-driven: the RefObjCommon icon column (source
column 54 -> +0x154) of every COS reference (TypeID 1/2/3, TID4 band 1..6).
CIFCOSStatus_BindCompanion (6AA290) puts it on the status icon slot (id 11)
and CIFPetMiniInfo (6B3AD0) on its picture (id 0x14); the sprite loader
resolves it under the icon\ root at bind time, so the resinfo pass never
sees it.
================
*/
export async function collectCosCharacterIconDdjReferences() {
	const COLUMN_ICON = 54;
	const iconPaths = new Set();
	for ( const fileName of listGameTextDataShards( TEXTDATA_FOLDER, /^characterdata.*\.txt$/i ) ) {
		const raw = await readGameText( `${TEXTDATA_FOLDER}/${fileName}` );
		for ( const line of raw.split( /\r?\n/ ) ) {
			if ( !line || line.startsWith( "//" ) ) {
				continue;
			}
			const cols = line.split( "\t" );
			const band = Number( cols[12] );
			if ( cols[0] !== "1" || cols[9] !== "1" || cols[10] !== "2" || cols[11] !== "3" || band < 1 || band > 6 ) {
				continue;
			}
			const icon = cols[COLUMN_ICON]?.trim().toLowerCase();
			if ( icon && icon.endsWith( ".ddj" ) ) {
				iconPaths.add( `icon/${normalizeAssetPath( icon )}` );
			}
		}
	}
	return [ ...iconPaths ].sort();
}

/*
================
collectSkillMasteryIconDdjReferences
================
*/
export async function collectSkillMasteryIconDdjReferences() {
	const raw = await readGameText( `${TEXTDATA_FOLDER}/skillmasterydata.txt` );
	return collectSkillMasteryIconDdjReferencesFromRows( raw.split( /\r?\n/ ) );
}

/*
================
collectSkillGroupIconDdjReferences
================
*/
export async function collectSkillGroupIconDdjReferences() {
	const raw = await readGameText( `${TEXTDATA_FOLDER}/skillgroup.txt` );
	return collectSkillGroupIconDdjReferencesFromRows( raw.split( /\r?\n/ ) );
}
