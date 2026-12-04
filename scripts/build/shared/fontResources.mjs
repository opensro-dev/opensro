/*
===========================================================================

fontResources.mjs - packaged TTF repair, JMX glyph metrics, native UI atlas

The fonts lane. Each packaged TTF is repaired by fontTools as a
content-addressed action (graph/action.mjs), keyed on the source font's
bytes, this module's code closure (the repair script lives here) and the
Python and fontTools versions that run it, so a warm build lays the three
repaired fonts down from the store instead of starting fontTools three
times (5.8 s of the lane's 9). The GDI atlas renders whenever the lane
runs: its pixels follow the machine's own Arial and rasterizer.

On Windows the atlas child declares what it reads (declaredPython.mjs):
its code, the Arial faces GDI renders and the GDI libraries that
rasterize them, so the lane keys on its reads and a Windows update that
replaces either reruns it. Undeclared, the child made the lane opaque,
keyed on every setting's answer: the e5a94a7d6 release rehearsal reran
it (7.3 s) for a pack baseline it never reads (#5204 item 11). Elsewhere
the child picks a FreeType face by settings and candidate paths only it
knows (native_ui_font_atlas.py freetype_face), so it stays undeclared and
the lane stays keyed on every setting.

===========================================================================
*/
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildGameTree } from "../../lib/gameTree.mjs";
import { defineAction, outputPath } from "../graph/action.mjs";
import { runPublicActions } from "./publicActions.mjs";

import {
	assertGameFileExists,
	fontPublicRoot,
	FONT_FOLDER,
	gameRoot,
	publicRoot,
	publishFileFromTemp,
	rebuildRoot,
	TEXTDATA_FOLDER,
	writeJson
} from "./resourceIo.mjs";
import { pythonToolchain, runPython } from "./pythonRun.mjs";
import { runDeclaredPython } from "./declaredPython.mjs";

// This module: the font repair actions' code closure (the repair script
// below is part of it).
const FONT_RESOURCES_MODULE = fileURLToPath( import.meta.url );
// The one platform whose atlas child declares its reads: GDI renders there.
const GDI_PLATFORM = "win32";
// The Windows folder when the environment does not name it.
const DEFAULT_WINDOWS_ROOT = "C:\\Windows";
// What GDI reads to render the atlas: the Arial faces native_ui_font_atlas.py
// asks for (FACE_NAME, normal and bold), the symbol face its star is drawn
// with (SYMBOL_FACE), and the libraries that rasterize them.
const GDI_FACE_FILES = Object.freeze( [ "Fonts/arial.ttf", "Fonts/arialbd.ttf", "Fonts/seguisym.ttf" ] );
const GDI_LIBRARIES = Object.freeze( [ "System32/gdi32.dll", "System32/gdi32full.dll" ] );

export const PACKAGED_FONTS = Object.freeze( [
	{
		fontIndex: 0,
		role: "default",
		family: "SRO Default",
		sourceFile: "\uAE30\uBCF8\uC11C\uCCB4.ttf",
		publicFile: "sro-default.ttf"
	},
	{
		fontIndex: 1,
		role: "chat",
		family: "SRO Chat",
		sourceFile: "\uCC44\uD305\uC11C\uCCB4.ttf",
		publicFile: "sro-chat.ttf"
	},
	{
		fontIndex: 2,
		role: "english",
		family: "SRO English",
		sourceFile: "\uC601\uBB38\uC11C\uCCB4.ttf",
		publicFile: "sro-english.ttf"
	}
] );
const nativeUiFontsByIndex = [
	{ fontIndex: 0, role: "ui-default", family: "Arial", nativeHeight: 9 },
	{ fontIndex: 1, role: "ui-small", family: "Arial", nativeHeight: 8 },
	{ fontIndex: 2, role: "ui-title", family: "Arial", nativeHeight: 12 },
	{ fontIndex: 3, role: "ui-medium", family: "Arial", nativeHeight: 11 },
	{ fontIndex: 4, role: "ui-large", family: "Arial", nativeHeight: 15 }
];
const nativeGdiPixelHeight = ( height ) => Math.round( (height * 0x60) / 0x48 );
const fontRepairScript = [
	"import sys",
	"from fontTools import subset",
	"from fontTools.ttLib import TTFont",
	"",
	"import io",
	"target = sys.argv[1]",
	"font = TTFont(io.BytesIO(sys.stdin.buffer.read()), recalcBBoxes=True, recalcTimestamp=False)",
	"",
	"bad_glyphs = set()",
	"for glyph_name in font.getGlyphOrder():",
	"    try:",
	"        _ = font['glyf'][glyph_name].numberOfContours",
	"    except Exception:",
	"        bad_glyphs.add(glyph_name)",
	"",
	"unicodes = set()",
	"for table in font['cmap'].tables:",
	"    for codepoint, glyph_name in table.cmap.items():",
	"        if glyph_name not in bad_glyphs:",
	"            unicodes.add(codepoint)",
	"",
	"options = subset.Options()",
	"options.drop_tables += ['DSIG']",
	"options.recalc_bounds = True",
	"options.recalc_timestamp = False",
	"subsetter = subset.Subsetter(options=options)",
	"subsetter.populate(unicodes=unicodes)",
	"subsetter.subset(font)",
	"",
	"font['name'].names = sorted(",
	"    font['name'].names,",
	"    key=lambda record: (record.platformID, record.platEncID, record.langID, record.nameID)",
	")",
	"font.save(target, reorderTables=True)"
].join( "\n" );
export async function buildFontResources() {
	const fontCatalog = await buildFontAssets();
	await writeJson( path.join( publicRoot, "assets", "fonts", "fonts.json" ), fontCatalog );
	return fontCatalog;
}
async function buildFontAssets() {
	await mkdir( fontPublicRoot, { recursive: true } );

	const glyphMetrics = {
		"0": await readJmxGlyphMetric( "0.dat" ),
		i: await readJmxGlyphMetric( "i.dat" ),
		y: await readJmxGlyphMetric( "y.dat" )
	};
	const defaultLineHeight = Math.max( ...Object.values( glyphMetrics ).map( ( metric ) => metric.height ) );
	const packagedFonts = {};

	for ( const font of PACKAGED_FONTS ) assertGameFileExists( fontGamePath( font ) );
	await repairPackagedFonts( fontPublicRoot );
	for ( const font of PACKAGED_FONTS ) {
		packagedFonts[font.role] = {
			sourcePath: fontGamePath( font ),
			publicPath: `/assets/fonts/${font.publicFile}`,
			family: font.family,
			role: font.role,
			lineHeight: defaultLineHeight
		};
	}

	const fontsByIndex = {};
	for ( const font of nativeUiFontsByIndex ) {
		fontsByIndex[String( font.fontIndex )] = {
			sourcePath: `${TEXTDATA_FOLDER}/textuisystem.txt:UIC_STT_FONTNAME`,
			publicPath: "",
			family: font.family,
			role: font.role,
			lineHeight: nativeGdiPixelHeight( font.nativeHeight ),
			nativeHeight: font.nativeHeight
		};
	}
	await buildNativeUiFontAtlas();

	return {
		sourcePath: FONT_FOLDER,
		defaultLineHeight,
		glyphMetrics,
		packagedFonts,
		fontsByIndex,
		nativeUiAtlas: {
			sourcePath:
				"SRO_Client.exe v1.150 native font path: sub_a122b0 -> sub_a17690 -> GetGlyphOutlineW(GGO_BITMAP)",
			jsonPublicPath: "/assets/fonts/native-ui-font-atlas.json",
			imagePublicPath: "/assets/fonts/native-ui-font-atlas.png",
			face: "Arial",
			availableStyleSlots: [ 0, 2 ]
		}
	};
}

/*
================
gdiAtlasReads

What the Windows atlas child reads beyond its code: the Arial faces GDI
renders and the GDI libraries that rasterize them, under the Windows
folder the environment names. A file a host lacks (gdi32full.dll before
Windows 10) is kept as a "missing" read, so its arrival reruns the lane.
================
*/
export function gdiAtlasReads( env ) {
	const windowsRoot = env.SystemRoot ?? env.windir ?? DEFAULT_WINDOWS_ROOT;
	return [ ...GDI_FACE_FILES, ...GDI_LIBRARIES ].map( file => path.join( windowsRoot, file ) );
}

async function buildNativeUiFontAtlas() {
	const scriptPath = path.join( rebuildRoot, "scripts", "build", "native_ui_font_atlas.py" );
	const atlasJsonPath = path.join( fontPublicRoot, "native-ui-font-atlas.json" );
	const atlasImagePath = path.join( fontPublicRoot, "native-ui-font-atlas.png" );
	// GDI renders into temp siblings, never into the served atlas files directly:
	// the same dev-server hold that turned fontTools' in-place ttf save into a
	// PermissionError (see repairFontForBrowser) applies to any served destination
	// a tool opens for write. publishFileFromTemp drops unchanged bytes without
	// touching the destination (atlas output is deterministic per machine) and
	// retry-renames the rest, falling back to an in-place write with a warning.
	const temporaryJsonPath = `${atlasJsonPath}.tmp`;
	const temporaryImagePath = `${atlasImagePath}.tmp`;

	// runPython owns the py -3 -> python fallback and its failure attribution
	// (see pythonRun.mjs); the publish runs once, AFTER the interpreter question
	// is settled, so a Node-side publish failure can never trigger a pointless
	// second Python run.
	const atlasArgs = [ scriptPath, temporaryJsonPath, temporaryImagePath ];
	const atlasOptions = {
		task: "Build the native UI font atlas with Win32 GDI",
		context: [ "The atlas is part of the CTextBoard style-slot contract; do not reuse a stale normal-only atlas." ],
		cwd: gameRoot
	};
	if ( process.platform === GDI_PLATFORM ) {
		await runDeclaredPython( atlasArgs, atlasOptions, { reads: gdiAtlasReads( process.env ) } );
	} else await runPython( atlasArgs, atlasOptions );
	await publishFileFromTemp( temporaryJsonPath, atlasJsonPath );
	await publishFileFromTemp( temporaryImagePath, atlasImagePath );
}

/*
================
fontRepairAction

One packaged font's repair as an action: the game's TTF in (a game
read, keyed by its bytes), the served TTF out. toolchain names the
Python and fontTools that write it; repair( bytes, target ) writes it
(fontTools by default).
================
*/
export function fontRepairAction( font, toolchain, publicFontRoot, repair = repairFontForBrowser ) {
	return defineAction( {
		name: `font:${font.publicFile}`,
		outputRoot: publicFontRoot,
		outputs: [ font.publicFile ],
		code: [ FONT_RESOURCES_MODULE ],
		params: { toolchain },
		run: async ( { action } ) => {
			await repair( buildGameTree().read( fontGamePath( font ) ), outputPath( action, font.publicFile ) );
		}
	} );
}

/*
================
repairPackagedFonts

Every packaged font from the action store, repairing the misses. Each
served font is claimed in the open publication whether it was repaired or
laid down: materialize does not claim. options: store (an open store),
toolchain (skips the version probe), repair (fontRepairAction's).
Returns the graph's results.
================
*/
export async function repairPackagedFonts( publicFontRoot, options = {} ) {
	const toolchain = options.toolchain ?? (await pythonToolchain( [ "fontTools" ] ));
	const actions = PACKAGED_FONTS.map( font => fontRepairAction( font, toolchain, publicFontRoot, options.repair ) );
	return runPublicActions( "font", actions, { store: options.store } );
}

/*
================
fontGamePath

A packaged font's TTF in the game.
================
*/
function fontGamePath( font ) {
	return `${FONT_FOLDER}/${font.sourceFile}`;
}

async function readJmxGlyphMetric( fileName ) {
	const source = `${FONT_FOLDER}/${fileName}`;
	const bytes = buildGameTree().read( source );
	const magic = bytes.subarray( 0, 12 ).toString( "ascii" );

	if ( magic !== "JMXVIMG11000" || bytes.length < 16 ) {
		throw new Error( `Unsupported JMX font metric file: ${source}` );
	}

	return {
		sourcePath: source,
		width: bytes.readUInt16LE( 12 ),
		height: bytes.readUInt16LE( 14 )
	};
}

async function repairFontForBrowser( bytes, target ) {
	// fontTools saves to a temp sibling, never to the served TTF directly: a dev
	// server holding the font (Windows readers without write/delete sharing)
	// made the previous in-place save die with PermissionError at the end of a
	// multi-minute build. publishFileFromTemp then skips unchanged bytes
	// (fontTools output is deterministic here: recalcTimestamp=False, sorted
	// name records, reorderTables) and retry-renames the rest.
	const temporaryTarget = `${target}.tmp`;

	// runPython owns the py -3 -> python fallback and its failure attribution
	// (see pythonRun.mjs): a PermissionError from a WORKING fontTools is an
	// operation failure and is reported as the held file it is, never as a
	// missing-fontTools environment problem. The publish runs once, after the
	// interpreter question is settled.
	await runPython( [ "-c", fontRepairScript, temporaryTarget ], {
		task: `Repair font for browser use: ${path.basename( target )}`,
		cwd: gameRoot,
		input: bytes
	} );
	await publishFileFromTemp( temporaryTarget, target );
}
