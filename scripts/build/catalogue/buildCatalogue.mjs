/*
===========================================================================

buildCatalogue.mjs - the website's static game catalogue (opensro-web C1-C9)

Two stages. The Go tool sro-catalogue writes what the server knows (the
reference rows, statuses, odds) and the JSON Schemas; this stage adds what
only the client knows: each item's tooltip, built by client-next's own
itemTooltip, and the web icons, encoded to WebP from the client's published
PNGs. Output: <generated>/catalogue/<release>/ and catalogue/latest.json.

usage: node scripts/build/catalogue/buildCatalogue.mjs [--release <id>] [--out <dir>] [--since <commit>]
       [--portraits <viewer base url>]
(--out writes the catalogue somewhere else, for a trial run; the inputs
always come from the generated tree. --since is the previous release's
commit: notes.json lists the player notes of the merges after it.
--portraits takes each monster's portrait from the published still family
(/assets/npc/hunting-portraits/, drawn by the asset build's viewer pass)
of the release served at that URL, e.g. http://127.0.0.1:5173/.)

===========================================================================
*/
// The client's own TypeScript loader (resolve and transform-mode type
// stripping), the one its tests and tools register.
import "../../../apps/client-next/tests/helpers/native-source-loader.mjs";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStatePath, clientPublicPath, generatedPath } from "../../lib/generatedRoot.mjs";
import { sharedCacheEnvironment } from "../../lib/goEnvironment.mjs";
import { runPython } from "../shared/pythonRun.mjs";
import { tooltipStream } from "./tooltipStream.mjs";
import { cachedFileWriter } from "./cachedFiles.mjs";
import { removeUnlinkedIdleFiles } from "../shared/cacheRetention.mjs";
import { fillFormerIds, readFormerIds } from "./formerIds.mjs";
import { playerNotes } from "./playerNotes.mjs";
import { publishedPortraits } from "./publishedPortraits.mjs";

// The client's TypeScript loads through the loader above, so these import
// late: an item's tooltip as the game prints it, and the website's bundle.
const { createMagicTable, itemTooltipRows } = await import( "./siteTooltip.mjs" );
const { writeTooltipBundle } = await import( "./tooltipBundle.mjs" );
const { skillTooltip } = await import( "../../../apps/client-next/src/engine/foundation/ui/skill-tooltip.ts" );
const { portShopTabCopy } = await import( "../../../apps/client-next/src/engine/foundation/ui/port-shop-copy.ts" );
const { createTooltipSkillDecoder } = await import(
	"../../../apps/client-next/src/engine/foundation/ui/skill-tooltip-catalog.ts"
);

const repositoryRoot = fileURLToPath( new URL( "../../../", import.meta.url ) );
const serverRoot = path.join( repositoryRoot, "apps", "server" );
// Our deployment's shard settings (#606): the site describes the shard it
// links to, whose beta values deploy.py passes from this file.
const SHARD_SETTINGS = path.join( serverRoot, "config", "shard-settings.json" );
// The WebP encoders' content cache (webp_pool.py): an image unchanged since
// any earlier build is linked, not encoded again.
const WEBP_CACHE = buildStatePath( "catalogue-webp-cache" );
// The tooltip files' content cache (cachedFiles.mjs), beside the WebP one.
const FILE_CACHE = buildStatePath( "catalogue-file-cache" );
const LAST_SWEEP = path.join( WEBP_CACHE, ".last-sweep" );
const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
// A requirement value no item asks for: requirements read as met (white),
// since the catalogue has no player to compare against.
const MET = 0xffff;
// What the client publishes for an icon, in preference order: the NTX
// container of an archive image (#5302 flipped those from PNG), then a PNG
// the build drew itself. encode_icons.py reads either.
const ICON_SOURCE_SUFFIXES = [ ".texture", ".png" ];

/*
================
parseArguments
================
*/
function parseArguments( argv ) {
	const options = { release: "dev", out: "", since: "", portraits: "", packItems: false, packImages: false };
	for ( let i = 0; i < argv.length; i++ ) {
		if ( argv[i] === "--release" ) options.release = argv[++i] ?? "";
		else if ( argv[i] === "--out" ) options.out = path.resolve( argv[++i] ?? "" );
		else if ( argv[i] === "--pack-items" ) options.packItems = true;
		else if ( argv[i] === "--pack-images" ) options.packImages = true;
		else if ( argv[i] === "--since" ) options.since = argv[++i] ?? "";
		else if ( argv[i] === "--portraits" ) options.portraits = argv[++i] ?? "";
		else throw Error( "unknown argument " + argv[i] );
	}
	if ( !/^[A-Za-z0-9._-]{1,64}$/.test( options.release ) ) throw Error( "invalid --release " + options.release );
	if ( options.since && !/^[0-9a-f]{7,40}$/i.test( options.since ) ) {
		throw Error( "invalid --since " + options.since );
	}
	if ( options.portraits && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test( options.portraits ) ) {
		throw Error( "--portraits must be the loopback viewer's base URL, e.g. http://127.0.0.1:5173/" );
	}
	return options;
}

/*
================
readJSON
================
*/
function readJSON( file ) {
	return JSON.parse( readFileSync( file, "utf8" ) );
}

/*
================
textLookup

The client's tooltip lookup: the display-name catalogue first, then the
system text (ui.ts lookup and hudCopy).
================
*/
function textLookup() {
	const catalogues = [ "textdataname.en.json", "textuisystem.en.json", "texthelp.en.json" ].map( name =>
		readJSON( clientPublicPath( "assets", "text", name ) ).entries ?? {}
	);
	return symbol => {
		if ( !symbol || symbol === "xxx" ) return "";
		for ( const entries of catalogues ) {
			if ( typeof entries[symbol] === "string" && entries[symbol] ) return entries[symbol];
		}
		return "";
	};
}

/*
================
hexRows

Client tooltip rows as catalogue rows: text and #rrggbb, a blank line bare.
================
*/
function hexRows( rows ) {
	return rows.map( row =>
		row.value.trim() === "" ?
			{ text: "" } :
			{ text: row.value, color: "#" + (row.color & 0xffffff).toString( 16 ).padStart( 6, "0" ) }
	);
}

/*
================
fillSkills

Each skill's name, mastery, icon and tooltip from the client's skill window
data (skillUi.json) and its own tooltip builder over skillData.json, as a
character who meets every requirement and has learned nothing sees it. The
mastery list comes from the same window data; race is the icon's folder.
================
*/
function fillSkills( skills, text ) {
	const ui = readJSON( clientPublicPath( "assets", "data", "skillUi.json" ) );
	const catalog = createTooltipSkillDecoder( readJSON( clientPublicPath( "assets", "data", "skillData.json" ) ) )
		.step(
			Number.MAX_SAFE_INTEGER
		);
	const masteryName = id => text( ui.masteries.find( m => m.id === id )?.name ?? "" );
	skills.masteries = ui.masteries.map( m => {
		const icon = webIconPath( m.icon );
		return {
			id: m.id,
			name: text( m.name ) || String( m.id ),
			race: /\/europe\//.test( icon ) ? "european" : "chinese",
			icon
		};
	} );
	const byId = new Map( ui.skills.map( s => [ s.id, s ] ) );
	const ranks = new Map( skills.skills.map( s => [ s.group + ":" + s.level, s.id ] ) );
	// Each group's highest rank: a requirement is "at least", so it is always met.
	const top = new Map();
	for ( const s of [ ...skills.skills ].sort( ( a, b ) => a.level - b.level ) ) top.set( s.group, s.id );
	const progression = {
		level: MET,
		skillPoints: Number.MAX_SAFE_INTEGER,
		stats: { strength: MET, intellect: MET },
		masteries: ui.masteries.map( m => ({ id: m.id, level: MET }) )
	};
	for ( const skill of skills.skills ) {
		const row = byId.get( skill.id );
		if ( row ) {
			skill.name = text( row.name ) || skill.name;
			skill.mastery = row.mastery;
			skill.icon = webIconPath( row.icon );
		}
		skill.tooltip = hexRows(
			skillTooltip(
				{ id: skill.id, catalog, learned: learnedFor( skill, ranks, top ), progression },
				text,
				masteryName
			)
		);
		// A rank with no name text (a weapon's basic attack, a hidden buff)
		// heads its tooltip with only " Lv n": give it the catalogue name.
		const heading = skill.tooltip[0];
		if ( heading?.text.startsWith( " Lv" ) ) heading.text = skill.name + heading.text;
	}
}

/*
================
learnedFor

The skills a reader of this rank is taken to have learned: every required
skill group at its highest rank, and the rank before this one, so the
tooltip shows this rank's own requirements, all met.
================
*/
function learnedFor( skill, ranks, top ) {
	const learned = skill.prerequisites.map( p => top.get( p.id ) ).filter( id => id !== undefined );
	const previous = ranks.get( skill.group + ":" + (skill.level - 1) );
	if ( previous !== undefined ) learned.push( previous );
	return learned;
}

/*
================
webIconPath

A client icon path as the catalogue's icons/ path (as the Go webIcon).
Skill-window paths carry the icon folder itself ("icon/skill/...").
================
*/
function webIconPath( media ) {
	const p = (media ?? "").trim().replaceAll( "\\", "/" ).toLowerCase();
	return !p || p === "xxx" ? "" : p.replace( /^icon\//, "" ).replace( /\.ddj$/, "" ) + ".webp";
}

/*
================
fillRegions

Every region the client names: its area and place from regioncode (the
region code RN_<AREA>_<PLACE>) and its English name from textzonename,
both keyed by region id. The rows the Go stage already wrote are the
port-only areas' own (catalogue.PortRegions: the Pharaoh Temple's
dungeons); they stay, and the client's name wins wherever it has one.
================
*/
function fillRegions( regions ) {
	const codes = readJSON( clientPublicPath( "assets", "text", "regioncode.json" ) ).entries ?? {};
	const names = readJSON( clientPublicPath( "assets", "text", "textzonename.en.json" ) ).entries ?? {};
	const port = new Map( (regions.regions ?? []).map( row => [ row.id, row ] ) );
	const ids = new Set(
		[ ...Object.keys( codes ), ...Object.keys( names ) ].map( Number ).concat( [ ...port.keys() ] )
	);
	regions.regions = [ ...ids ].filter( id => id > 0 ).sort( ( a, b ) => a - b ).map( id => {
		const place = codes[id] ?? "", area = /^RN_([A-Z]+)_/.exec( place )?.[1]?.toLowerCase();
		const name = names[id] ?? port.get( id )?.name;
		return {
			id,
			...(area ? { area } : {}),
			...(place ? { place } : {}),
			...(name ? { name } : {})
		};
	} );
}

/*
================
searchEntries

The name index: every item, quest, monster and NPC, each skill group once
(its first rank), and every named region once per name.
================
*/
function searchEntries( files ) {
	const entries = [];
	const add = ( kind, rows ) => {
		for ( const row of rows ) {
			if ( row.name ) {
				entries.push( { kind, id: row.id, name: row.name, ...(row.icon ? { icon: row.icon } : {}) } );
			}
		}
	};
	add( "item", files.items );
	const groups = new Map();
	for ( const skill of files.skills ) {
		const first = groups.get( skill.group );
		if ( !first || skill.level < first.level ) groups.set( skill.group, skill );
	}
	add( "skill", [ ...groups.values() ] );
	add( "quest", files.quests );
	add( "monster", files.monsters );
	add( "npc", files.npcs );
	const names = new Map();
	for ( const region of files.regions ) {
		if ( region.name && !names.has( region.name ) ) names.set( region.name, region );
	}
	add( "region", [ ...names.values() ] );
	return entries;
}

/*
================
atlasTiles

Every world region's minimap art the client publishes (minimap/<x>x<z>,
a .texture or a .png) and the WebP it becomes (atlas/<x>x<z>.webp), in
name order.
================
*/
function atlasTiles( out ) {
	const directory = clientPublicPath( "assets", "images", "Media_extracted", "minimap" );
	const tiles = [];
	for ( const name of readdirSync( directory ).sort() ) {
		const match = /^(\d+x\d+)\.(?:texture|png)$/i.exec( name );
		if ( match ) {
			tiles.push( [ match[1], [ path.join( directory, name ), path.join( out, "atlas", match[1] + ".webp" ) ] ] );
		}
	}
	return tiles;
}

/*
================
iconSource

The file the client publishes for one catalogue icon (icons/<path>.webp):
its .texture container, else a build-drawn .png, else null.
================
*/
function iconSource( icon ) {
	const stem = icon.replace( /\.webp$/, "" ).split( "/" );
	for ( const suffix of ICON_SOURCE_SUFFIXES ) {
		const source = clientPublicPath(
			"assets",
			"images",
			"Media_extracted",
			"icon",
			...stem.slice( 0, -1 ),
			stem.at( -1 ) + suffix
		);
		if ( existsSync( source ) ) return source;
	}
	return null;
}

/*
================
iconPairs

The image the client publishes for each icon and the WebP the catalogue
writes beside the JSON (icons/<path>.webp). Rows name icons but none has a
source only when the client tree publishes them under a name this reader
does not know: that throws, since the release would ship with no icon at
all (#5302 did that silently, release c5844e1).
================
*/
function iconPairs( rows, out ) {
	const pairs = new Map();
	let named = 0;
	for ( const item of rows ) {
		if ( !item.icon || pairs.has( item.icon ) ) continue;
		named += 1;
		const source = iconSource( item.icon );
		if ( source ) pairs.set( item.icon, [ source, path.join( out, "icons", ...item.icon.split( "/" ) ) ] );
	}
	if ( named > 0 && pairs.size === 0 ) {
		throw new Error(
			`catalogue: ${named} icons named, none published under ${ICON_SOURCE_SUFFIXES.join( " or " )}`
		);
	}
	return [ ...pairs.entries() ];
}

/*
================
main
================
*/
async function main() {
	const options = parseArguments( process.argv.slice( 2 ) );
	const root = options.out || generatedPath( "catalogue" ), out = path.join( root, options.release );
	const work = mkdtempSync( path.join( tmpdir(), "sro-catalogue-" ) );
	try {
		execFileSync( "go", [
			"run",
			"-buildvcs=false",
			"./cmd/tools/sro-catalogue",
			"-out",
			work,
			"-release",
			options.release
		], {
			cwd: serverRoot,
			// The operator's own environment still wins, as it does for sro-nomad;
			// the tool is compiled once for every checkout (goEnvironment.mjs).
			env: sharedCacheEnvironment( { ...readJSON( SHARD_SETTINGS ), ...process.env } ),
			stdio: [ "ignore", "inherit", "inherit" ]
		} );
		const text = textLookup();
		const references = new Map(
			readJSON( path.join( work, "_build", "item-references.json" ) ).map( r => [ r.refObjId, r ] )
		);
		const items = readJSON( path.join( work, "items.json" ) );
		const magicRows = readJSON( path.join( work, "_build", "magic-options.json" ) );
		// A catalogue row is the item as it drops: no plus, no options, lowest
		// variance, full durability, through the website's own tooltip code.
		const noMagic = createMagicTable( [] );
		for ( const item of items.items ) {
			const reference = references.get( item.id );
			if ( !reference?.nativeFields ) continue;
			item.tooltip = itemTooltipRows(
				{ refObjId: reference.refObjId },
				{
					name: reference.name,
					typeFlags: reference.typeFlags,
					fields: reference.nativeFields,
					descriptionSymbol: reference.descriptionSymbol,
					recipe: reference.recipe
				},
				noMagic,
				text
			);
		}
		const skills = readJSON( path.join( work, "skills.json" ) );
		fillSkills( skills, text );
		// The SoX shine sheet (items.rareShine) ships beside the item icons.
		const shineRows = items.rareShine ? [ items.rareShine ] : [];
		const iconRows = [ ...items.items, ...skills.skills, ...skills.masteries, ...shineRows ];
		const pairs = iconPairs( iconRows, out );
		const iconSet = new Set( pairs.map( ( [icon] ) => icon ) );
		for ( const row of iconRows ) {
			if ( row.icon && !iconSet.has( row.icon ) ) delete row.icon;
		}
		// A shine whose sheet is not published names nothing to draw.
		if ( items.rareShine && !items.rareShine.icon ) delete items.rareShine;
		rmSync( out, { recursive: true, force: true } );
		mkdirSync( path.join( out, "schema" ), { recursive: true } );
		writeFileSync( path.join( out, "items.json" ), JSON.stringify( items ) + "\n" );
		const write = cachedFileWriter( FILE_CACHE );
		const stream = options.packItems ? tooltipStream( out, options.release, write ) : null;
		const tooltip = await writeTooltipBundle( {
			out,
			items: items.items,
			references,
			magicRows,
			text,
			writeFile: stream?.write ?? write
		} );
		if ( stream ) writeFileSync( path.join( root, "tooltip-items.json" ), stream.finish( tooltip.items ) );
		console.log(
			`tooltip bundle: ${tooltip.items} items, ${tooltip.symbols} text symbols, ${tooltip.vectors} golden vectors`
		);
		writeFileSync( path.join( out, "skills.json" ), JSON.stringify( skills ) + "\n" );
		const regions = readJSON( path.join( work, "regions.json" ) );
		fillRegions( regions );
		writeFileSync( path.join( out, "regions.json" ), JSON.stringify( regions ) + "\n" );
		const npcs = readJSON( path.join( work, "npcs.json" ) );
		for ( const tab of npcs.npcs.flatMap( npc => npc.tabs ) ) {
			// A tab the port synthesizes has no text row; the shop window's
			// port copy names it (port-shop-copy.ts).
			tab.label = text( tab.labelSymbol ) || portShopTabCopy( tab.labelSymbol ) || tab.labelSymbol;
		}
		writeFileSync( path.join( out, "npcs.json" ), JSON.stringify( npcs ) + "\n" );
		const search = readJSON( path.join( work, "search.json" ) );
		search.entries = searchEntries( {
			items: items.items,
			skills: skills.skills,
			quests: readJSON( path.join( work, "quests.json" ) ).quests,
			monsters: readJSON( path.join( work, "monsters.json" ) ).monsters,
			npcs: npcs.npcs,
			regions: regions.regions
		} );
		writeFileSync( path.join( out, "search.json" ), JSON.stringify( search ) + "\n" );
		const notes = readJSON( path.join( work, "notes.json" ) );
		notes.since = options.since;
		notes.entries = playerNotes( repositoryRoot, options.since );
		writeFileSync( path.join( out, "notes.json" ), JSON.stringify( notes ) + "\n" );
		const monsters = readJSON( path.join( work, "monsters.json" ) );
		const portraitPairs = [];
		if ( options.portraits ) {
			const { drawn, failed } = await publishedPortraits( {
				viewerBase: options.portraits,
				monsters: monsters.monsters,
				workDir: path.join( work, "portraits" )
			} );
			for ( const monster of monsters.monsters ) {
				const png = drawn.get( monster.id );
				if ( !png ) continue;
				monster.portrait = "portraits/" + monster.id + ".webp";
				portraitPairs.push( [ png, path.join( out, "portraits", monster.id + ".webp" ) ] );
			}
			for ( const failure of failed ) {
				console.log(
					`portrait ${failure.id}: ${failure.reason}${failure.stage ? " at " + failure.stage : ""}`
				);
			}
		}
		fillFormerIds( monsters.monsters, await readFormerIds() );
		writeFileSync( path.join( out, "monsters.json" ), JSON.stringify( monsters ) + "\n" );
		const atlas = readJSON( path.join( work, "atlas.json" ) );
		const tiles = atlasTiles( out );
		atlas.tiles = tiles.map( ( [key] ) => key.split( "x" ).map( Number ) );
		writeFileSync( path.join( out, "atlas.json" ), JSON.stringify( atlas ) + "\n" );
		// Every other file and schema the Go tool wrote is published as written.
		for ( const name of readdirSync( work ) ) {
			if (
				name.endsWith( ".json" ) &&
				![
					"items.json",
					"skills.json",
					"regions.json",
					"npcs.json",
					"search.json",
					"atlas.json",
					"notes.json",
					"monsters.json"
				]
					.includes(
						name
					)
			) {
				writeFileSync( path.join( out, name ), readFileSync( path.join( work, name ) ) );
			}
		}
		for ( const schema of readdirSync( path.join( work, "schema" ) ) ) {
			writeFileSync( path.join( out, "schema", schema ), readFileSync( path.join( work, "schema", schema ) ) );
		}
		if ( options.packImages ) {
			const images = path.join( work, "images.json" );
			writeFileSync(
				images,
				JSON.stringify( {
					icons: [ ...pairs.map( ( [, pair] ) => pair ), ...portraitPairs ],
					tiles: tiles.map( ( [, pair] ) => pair )
				} )
			);
			await runPython( [
				fileURLToPath( new URL( "./pack_images.py", import.meta.url ) ),
				images,
				WEBP_CACHE,
				root,
				options.release
			], { task: "catalogue image stream" } );
		} else {
			const list = path.join( work, "icons.json" );
			writeFileSync( list, JSON.stringify( pairs.map( ( [, pair] ) => pair ) ) );
			await runPython( [ fileURLToPath( new URL( "./encode_icons.py", import.meta.url ) ), list, WEBP_CACHE ], {
				task: "catalogue icons"
			} );
			const tileList = path.join( work, "tiles.json" );
			writeFileSync( tileList, JSON.stringify( tiles.map( ( [, pair] ) => pair ) ) );
			await runPython(
				[ fileURLToPath( new URL( "./encode_tiles.py", import.meta.url ) ), tileList, WEBP_CACHE ],
				{
					task: "catalogue atlas tiles"
				}
			);
			if ( portraitPairs.length ) {
				const portraitList = path.join( work, "portraits.json" );
				writeFileSync( portraitList, JSON.stringify( portraitPairs ) );
				await runPython( [
					fileURLToPath( new URL( "./encode_icons.py", import.meta.url ) ),
					portraitList,
					WEBP_CACHE
				], {
					task: "catalogue portraits"
				} );
			}
		}
		writeFileSync(
			path.join( root, "latest.json" ),
			JSON.stringify( { release: options.release, generatedAt: items.generatedAt } ) + "\n"
		);
		console.log(
			`catalogue ${options.release}: ${items.items.length} items, ${pairs.length} icons, ${tiles.length} atlas tiles -> ${out}`
		);
		// Both caches link their entries into the catalogues that use them:
		// an entry no catalogue links any more goes once idle
		// (cacheRetention.mjs; until 2026-12-02 neither cache ever shrank, #5087).
		const elapsed = Date.now() - Number( existsSync( LAST_SWEEP ) ? readFileSync( LAST_SWEEP, "utf8" ) : 0 );
		if ( elapsed >= 0 && elapsed < SWEEP_INTERVAL_MS ) return;
		const files = await removeUnlinkedIdleFiles( FILE_CACHE, { depth: 1 } );
		const images = await removeUnlinkedIdleFiles( WEBP_CACHE );
		writeFileSync( LAST_SWEEP, String( Date.now() ) );
		console.log( `catalogue caches: dropped ${files.removed + images.removed} unlinked idle entries` );
	} finally {
		rmSync( work, { recursive: true, force: true } );
	}
}

await main();
