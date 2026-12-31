/*
===========================================================================

buildEquipmentVisuals.mjs - the per-item equipment catalog (dress.equipment)

One record per itemdata row, keyed by RefItemID, carrying its codename and
one converted attachment per wearable body. It is the only catalog every
appearance path uses: RefItemIDs from the world, the character list and
creation, and codenames from the reference appearance and the title crowd
(the native client resolves those through GlobalDataManager_GetItemRecordByCodeName).

===========================================================================
*/
import { buildDefaultWear } from "./buildDefaultWear.mjs";
import { defaultWearLanguage } from "./defaultWearPolicy.mjs";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RESINFO_FOLDER } from "../../lib/gameTree.mjs";
import { extractedRoot } from "../world/paths.mjs";
import { loadAvatarVisualOverrides } from "./avatarVisualOverrides.mjs";
import { resolveRoster } from "./resolveCharRoster.mjs";
import {
	buildAuxiliaryAvatarSets,
	buildAuxiliarySet,
	buildItemSetGlb,
	chooseDonor,
	createDonorLoader
} from "./itemAttachments.mjs";
import { dataAssetExists, loadDataAsset } from "../shared/jmxAssetIO.mjs";
import { runGraph } from "../graph/graph.mjs";
import { replayReads, trackReads } from "../graph/reads.mjs";
import { openStore } from "../graph/store.mjs";
import { claimPublicFile } from "../shared/publicationLedger.mjs";
import { buildStatePath } from "../../lib/generatedRoot.mjs";
import { parseCharacterBsr } from "./formats.mjs";
import { balloonLeftModel, loadEquipmentRecords } from "./equipmentVisualRecords.mjs";
import { loadBerserkLooks } from "./berserkLooks.mjs";
import { loadVisualChanges, NASRUN_SKILL_MARKER } from "./visualChanges.mjs";
import { laterTransformAuras, loadLaterAnimationSources } from "./laterAnimationSets.mjs";
import { wornEffectRows } from "./equipmentParticles.mjs";
import { isAnimatedHandle } from "./equipmentSources.mjs";
import {
	equipmentGlowCatalog,
	equipmentGlowGlb,
	equipmentGlowModelIds,
	markEventGlowSources
} from "./equipmentGlowMetadata.mjs";
import { publishEquipmentParticleMetadata } from "./equipmentParticles.mjs";
import { modelReadRoots, publicAssetsRoot, publicRoot } from "../world/paths.mjs";
import { readPublishedAssetBytesSync } from "../../lib/publishedAsset.mjs";
import { publishBytesAtomically } from "../shared/atomicPublish.mjs";
import { MOONLIT_MESHES, moonlitGlb, moonlitModelPath } from "./moonlitThiefSuit.mjs";
import { sha256Hex } from "../shared/hash.mjs";
import { compareText } from "../shared/textOrder.mjs";
import { removeIdleEntries } from "../shared/cacheRetention.mjs";
import { replaceFileSync } from "../shared/atomicPublish.mjs";

// The equipment slots equipmentGlowModelIds reads glows for.
const GLOW_SLOT_WEAPON = 6;
const GLOW_SLOT_SHIELD = 7;

const MODULE_FILE = fileURLToPath( import.meta.url );
// The trees an item set's build reads: extracted game data and converted images.
const ITEM_SET_READ_ROOTS = modelReadRoots();
// Every set's converted GLB, before publication: what a set publishes is
// known only once all are converted (publishItemSets), and a weapon or
// shield is published with its glows. Kept between builds so a hit can
// hand them to that step.
const PLAIN_ITEM_SET_ROOT = buildStatePath( "equipment-plain" );

/*
================
itemSetAction

One equipment item set (a body and its item BSRs) as a cached action
(graph/action.mjs). Its reads are discovered as it runs. The donor body
is chosen before the action (chooseDonor reads the roster's textdata,
outside every root), so its BSR path is a parameter: a roster change
that moves a body to another donor moves the key. The donor's own reads
come from donorWithReads, recorded once per donor BSR and replayed into
every set that wears it, so a change to the donor's files misses them
all. It writes its plain GLB under PLAIN_ITEM_SET_ROOT and publishes
nothing (publishItemSets does). The result is the catalog entry
({ glb, parts, covers, sources }), naming the set's own public path.
================
*/
export function itemSetAction( set, donorWithReads ) {
	const fileName = `${set.key.toLowerCase()}.glb`;
	return {
		name: `equipment:${set.key}`,
		// Written whole inside its run (the publishing step only reads the
		// plain GLB): the store and the state folder share one copy.
		link: true,
		outputRoot: PLAIN_ITEM_SET_ROOT,
		outputs: [ fileName ],
		code: [ MODULE_FILE ],
		// ownModifiers always joins the params (#4753): every set publishes
		// its own BSR modifiers by default, so the key names the rule, and
		// an explicit opt-out keys apart from the set it would alias.
		params: {
			key: set.key,
			donorBsr: set.donor.bsrPath,
			paths: set.paths,
			// A weapon or shield, whose published GLB may carry glows.
			held: set.held,
			ownModifiers: set.ownModifiers !== false
		},
		discoverRoots: ITEM_SET_READ_ROOTS,
		run: async ( { outputRoot } ) => {
			const { donor: found, reads } = await donorWithReads( set.donor );
			replayReads( reads );
			const entry = await buildItemSetGlb( {
				tag: "equipment",
				key: set.key,
				...found,
				pieces: set.paths.map( ( itemBsrPath, i ) => ({ part: `EQ${i}`, itemBsrPath }) ),
				outSubdir: "equipment",
				ownModifiers: set.ownModifiers !== false,
				write: ( _diskPath, bytes ) => writePlainItemSet( path.join( outputRoot, fileName ), bytes )
			} );
			if ( !entry ) throw Error( `Empty equipment conversion ${set.code}: ${set.paths}` );
			return entry;
		}
	};
}

/*
================
glowedSetAction

A set's published GLB: its plain GLB (declared input) with the
enhancement glows of ids embedded (equipmentGlowGlb), or unchanged when
no row of the catalog glows on it, as for everything but weapons and
shields. The ids and their catalog rows are the parameters; the glow
textures it reads are discovered.
================
*/
function glowedSetAction( fileName, ids, glows ) {
	const glowIds = ids ? [ ...ids ] : [];
	return {
		name: `equipment-glow:${fileName}`,
		link: true,
		inputRoot: PLAIN_ITEM_SET_ROOT,
		inputs: [ fileName ],
		outputRoot: path.join( publicAssetsRoot, "char", "equipment" ),
		outputs: [ fileName ],
		code: [ MODULE_FILE ],
		params: { ids: glowIds, rows: glowIds.map( id => [ id, glows.get( Number( id ) ) ?? null ] ) },
		discoverRoots: ITEM_SET_READ_ROOTS,
		run: async ( { outputRoot } ) => {
			const plain = readFileSync( path.join( PLAIN_ITEM_SET_ROOT, fileName ) );
			replaceFileSync(
				path.join( outputRoot, fileName ),
				glowIds.length ? equipmentGlowGlb( plain, glowIds, glows ) : plain
			);
		}
	};
}

/*
================
writePlainItemSet

A set's plain GLB, into the action's output folder (the graph made
it); the store hashes the file once the run returns.
================
*/
function writePlainItemSet( file, bytes ) {
	replaceFileSync( file, bytes );
}

/*
================
animatedEquipmentEntry

A worn resource with its own skeleton AND animation is drawn as its own
animated handle, like an avatar's auxiliary resource. In v1.150 that is the
18 EU shoulder garments, whose crystals spin through clothes_sa.ban, the
two Santa hat avatars, and the Demon Shaitan accessory of the later mall
avatars. Baking it onto the wearer would freeze it. Returns null for every
other resource.
Weapons never take this path: their private markers are skill launch
points (equipmentParticles.mjs refuses an animated weapon branch).

INFERENCE: the item is linked as a CRTBranch under its .bsr socket
(ABC680) and its installation plays the resource's own BAN, as an avatar's
second handle does (8E9DD0).
================
*/
async function animatedEquipmentEntry( row, paths, cache ) {
	if ( paths.length !== 1 || row.slot === GLOW_SLOT_WEAPON || row.slot === GLOW_SLOT_SHIELD ) return null;
	const source = paths[0], key = "auxiliary:" + source;
	if ( cache.has( key ) ) return cache.get( key );
	const bsr = parseCharacterBsr( await loadDataAsset( source ), source );
	let entry = null;
	if ( isAnimatedHandle( bsr ) ) {
		const name = sha256Hex( source ).slice( 0, 20 ),
			auxiliary = await buildAuxiliarySet( source, `/assets/char/equipment/equipment_aux_${name}.glb`, "EQ0" );
		// The body draws nothing of its own; the auxiliary handle is the item.
		entry = { glb: auxiliary.glb, parts: [], covers: {}, sources: auxiliary.sources, auxiliary };
	}
	cache.set( key, entry );
	return entry;
}

/*
================
publishMoonlitVariants

Port-only, not native: each level-20 thief suit's body entry gains a
moonlit entry, the higher suit's retail mesh with the Moonlit Ash texture
(moonlitThiefSuit.mjs). The higher suit's own entry is untouched, so its
wearers keep the retail look. One variant model per mesh and body.
================
*/
async function publishMoonlitVariants( records ) {
	const meshes = new Map(), variants = new Map();
	for ( const record of Object.values( records ) ) {
		for ( const [body, entry] of Object.entries( record.bodies ) ) {
			if ( entry ) meshes.set( record.model + "|" + body, entry );
		}
	}
	for ( const record of Object.values( records ) ) {
		const moonlit = MOONLIT_MESHES.get( record.model );
		if ( !moonlit ) continue;
		for ( const [body, entry] of Object.entries( record.bodies ) ) {
			if ( !entry ) continue;
			const target = meshes.get( moonlit.mesh + "|" + body );
			if ( !target || target.auxiliary ) throw Error( `Moonlit: no static ${moonlit.mesh} model for ${body}` );
			let variant = variants.get( target.glb );
			if ( !variant ) {
				variant = { ...target, glb: moonlitModelPath( target.glb ) };
				await publishBytesAtomically(
					path.join( publicRoot, variant.glb ),
					moonlitGlb( readPublishedAssetBytesSync( target.glb, publicRoot ), moonlit.warmCloth )
				);
				variants.set( target.glb, variant );
			}
			entry.moonlit = variant;
		}
	}
	if ( variants.size !== MOONLIT_MESHES.size ) throw Error( "Moonlit: expected one model per level-20 thief mesh" );
	console.log( `[equipment] ${variants.size} Moonlit Ash thief suit models` );
}

/*
================
buildItemSets

Runs every unique item set as an action and fills its shared entry.
Each leaves its plain GLB under PLAIN_ITEM_SET_ROOT; nothing is published
or claimed here (publishItemSets). Returns how many were hits.
================
*/
async function buildItemSets( sets, options ) {
	const loadDonor = createDonorLoader(), donors = new Map();
	// The loader reads a donor's BSR and skeleton once per donor BSR;
	// trackReads keeps those reads, under the same key, so every set that
	// wears the donor records them, whichever body chose it.
	const donorWithReads = ( donor ) => {
		if ( !donors.has( donor.bsrPath ) ) {
			donors.set(
				donor.bsrPath,
				trackReads( () => loadDonor( donor ) ).then( ( { result, reads } ) => ({ donor: result, reads }) )
			);
		}
		return donors.get( donor.bsrPath );
	};
	const store = options.store ?? (await openStore());
	let results;
	try {
		results = await runGraph( sets.map( set => itemSetAction( set, donorWithReads ) ), { store } );
	} finally {
		if ( !options.store ) await store.shutdown();
	}
	// The plain GLBs of sets this build no longer has go once idle
	// (cacheRetention.mjs); until 2026-12-02 they stayed for good (#5087).
	const current = new Set( sets.map( plainFileName ) );
	await removeIdleEntries( PLAIN_ITEM_SET_ROOT, { keep: name => current.has( name ) } );
	let stored = 0;
	for ( const set of sets ) {
		const outcome = results[`equipment:${set.key}`];
		if ( outcome.hit ) stored += 1;
		Object.assign( set.entry, outcome.result );
	}
	return stored;
}

/*
================
plainFileName

A set's file under PLAIN_ITEM_SET_ROOT, and under the public equipment
folder when it is the one published for its content.
================
*/
function plainFileName( set ) {
	return `${set.key.toLowerCase()}.glb`;
}

/*
================
sharedModelPaths

Which published model each model's catalog entry names when every content
is published once: models are { glb, content }, the result maps each glb
to the lowest path with its content (compareText, the order a pack group
picks its member by, assetPackAliases.mjs), so the choice does not depend
on build order.
================
*/
export function sharedModelPaths( models ) {
	const lowest = new Map();
	for ( const { glb, content } of models ) {
		const found = lowest.get( content );
		if ( found === undefined || compareText( glb, found ) < 0 ) lowest.set( content, glb );
	}
	return new Map( models.map( ( { glb, content } ) => [ glb, lowest.get( content ) ] ) );
}

/*
================
publishItemSets

Publishes one GLB per distinct content and points every set's entry at
it. An item set is keyed by its body and source paths, because the donor
skeleton can change the conversion. For most items both races wear it
does not: the CH and EU sets come out byte for byte the same (62 pairs
in v1.150, 942 pairs and 246 MB with the later mall avatars, #5087), and
the client, which keys a loaded model by its path, fetched, parsed and
uploaded each twice.

What a set publishes is its plain bytes and the glows embedded in them
(glowedSetAction's parameters), so sets that agree on both publish the
same file. Of those, only the lowest path's action runs, and its file
is the one claimed: no other path is ever laid in the tree. So an eu_*
body may name a ch_* file; the prefix says which set owns the path, not
who may wear it. glowing loses every set's model, leaving the models
this pass did not build.

Returns how many sets share another's file.
================
*/
async function publishItemSets( sets, glowing, glows, store ) {
	const actions = new Map(), models = [];
	for ( const set of sets ) {
		const fileName = plainFileName( set ), glb = set.entry.glb;
		const plain = await store.hashFile( path.join( PLAIN_ITEM_SET_ROOT, fileName ) );
		if ( plain === undefined ) throw Error( `Equipment set has no plain model: ${fileName}` );
		const action = glowedSetAction( fileName, glowing.get( glb ), glows );
		glowing.delete( glb );
		actions.set( glb, action );
		models.push( { glb, content: plain + JSON.stringify( action.params ) } );
	}
	const shared = sharedModelPaths( models );
	const published = models.filter( ( { glb } ) => shared.get( glb ) === glb );
	await runGraph( published.map( ( { glb } ) => actions.get( glb ) ), { store } );
	for ( const set of sets ) {
		const own = set.entry.glb;
		if ( shared.get( own ) === own ) claimPublicFile( path.join( publicRoot, own ) );
		else set.entry.glb = shared.get( own );
	}
	return sets.length - published.length;
}

/*
================
buildEquipmentVisuals

Converts every equippable and avatar item for each body it fits, sharing one
conversion between items with the same native source paths, then builds the
default and fortress wear and the enhancement glow metadata.
================
*/
/*
================
costumeEffects

Port-only (SRO_NASRUN, #4407): each costume piece that names an effect
set carries that set's steady auras as a worn avatar's (avatarEffects),
read from the Nasrun skill import's marker, then its animation set's
transformation auras (laterTransformAuras: keep03), so they stand, walk
and run with the costume and leave with it. Only the piece that names
the effect set (the body) carries them, so each aura is worn once.
================
*/
function costumeEffects( pieces ) {
	const marker = path.join( extractedRoot, NASRUN_SKILL_MARKER );
	if ( !pieces.length || !existsSync( marker ) ) return {};
	const sets = JSON.parse( readFileSync( marker, "utf8" ) ).costumeEffects ?? {}, out = {};
	const auras = laterTransformAuras( loadLaterAnimationSources( extractedRoot ) );
	for ( const piece of pieces ) {
		if ( !piece.effectSet ) continue;
		const rows = [ ...(sets[piece.effectSet] ?? []), ...(auras[piece.animation.toLowerCase()] ?? []) ];
		if ( rows.length ) out[piece.id] = wornEffectRows( piece.effectSet, rows );
	}
	return out;
}

/*
================
spiritItemEffects

Port-only (SRO_NASRUN): each Devil's Spirit's presentation records by
transition, { codename: { equip, unequip, awake, expire: record name } },
as the later client's itemeffect.txt names them (the Nasrun skill
import's marker, nasrun_import.item_effects). The records themselves
join the named effect table with the import's skilleffect rows. Empty
without the import.
================
*/
function spiritItemEffects() {
	const marker = path.join( extractedRoot, NASRUN_SKILL_MARKER );
	if ( !existsSync( marker ) ) return {};
	return JSON.parse( readFileSync( marker, "utf8" ) ).itemEffects ?? {};
}

export async function buildEquipmentVisuals( dress, options = {} ) {
	dress.defaultWearLanguage = defaultWearLanguage();
	const rows = loadEquipmentRecords(),
		roster = resolveRoster().resolved,
		cache = new Map(),
		out = {};
	// Separate native table: never inherit this from an item's linked model row.
	dress.avatarVisualOverrides = loadAvatarVisualOverrides(
		`${RESINFO_FOLDER}/avataritemdata.txt`,
		rows
	);
	dress.avatarAuxiliary = await buildAuxiliaryAvatarSets( dress.avatarVisualOverrides );
	const cacheKey = ( body, paths ) => body + ":" + paths.join( "|" );
	// Weapons and shields may carry enhancement glows, known only once every
	// row is mapped: a set's GLB is published once, glow included, instead
	// of written plain and rewritten with the glow on every build.
	const glows = equipmentGlowCatalog();
	// Items sharing native source paths share one conversion.
	const sets = [];
	for ( const row of rows.values() ) {
		const avatar = row.avatar;
		const record = {
			code: row.code,
			slot: row.slot,
			armorClass: row.armorClass,
			thiefSuit: row.thiefSuit,
			visualMask: row.visualMask,
			visualPriority: row.visualPriority,
			source: row.modelSource,
			model: row.resolvedModel,
			...(avatar ? { avatarSlot: row.tid[3] - 1 } : {}),
			bodies: {}
		};
		out[row.id] = record;
		if ( row.slot === null && !avatar ) continue;
		for ( const race of [ "CH", "EU" ] ) {
			for ( const sex of [ "M", "W" ] ) {
				if ( row.country !== 3 && row.country !== (race === "CH" ? 0 : 1) ) continue;
				if ( row.sex !== 2 && row.sex !== (sex === "M" ? 1 : 0) ) continue;
				const body = `${race}_${sex}`, model = row.resolvedModel;
				if ( !model ) {
					record.bodies[body] = null;
					continue;
				}
				// 870040: EU axes/daggers are paired; female harps use their authored _f resource.
				const dual = row.tid[2] === 6 && [ 9, 13 ].includes( row.tid[3] );
				const paths = dual ?
					[ model.replace( /\.bsr$/, "_r.bsr" ), model.replace( /\.bsr$/, "_l.bsr" ) ] :
					[
						row.tid[2] === 6 && row.tid[3] === 14 && sex === "W" ?
							model.replace( /\.bsr$/, "_f.bsr" ) :
							model
					];
				const animated = await animatedEquipmentEntry( row, paths, cache );
				if ( animated ) {
					record.bodies[body] = animated;
					continue;
				}
				const key = cacheKey( body, paths );
				let entry = cache.get( key );
				if ( !entry ) {
					// A placeholder every record of this set shares; the set's
					// action fills it once the graph has run.
					const donor = chooseDonor( roster, race, sex );
					if ( !donor ) throw Error( `Missing donor ${body}` );
					entry = {};
					cache.set( key, entry );
					sets.push( {
						entry,
						body,
						donor,
						paths,
						code: row.code,
						key: body + "_" + sha256Hex( key ).slice( 0, 20 ),
						held: row.slot === GLOW_SLOT_WEAPON || row.slot === GLOW_SLOT_SHIELD
					} );
				}
				record.bodies[body] = entry;
			}
		}
	}
	// Port-only, not native (#4668): a worn balloon is a pair of animated
	// handles on the spine. The record's own entry carries the right-hand
	// one (animatedEquipmentEntry); the left hangs as the item's auxiliary
	// avatar beside it, as an override's second handle does.
	for ( const row of rows.values() ) {
		if ( !row.balloon || !row.resolvedModel ) continue;
		dress.avatarAuxiliary[row.id] = await buildAuxiliarySet(
			balloonLeftModel( row.resolvedModel ),
			`/assets/char/equipment/avatar_aux_${row.id}.glb`,
			"AVATAR_AUX"
		);
	}
	// Port-only (SRO_NASRUN, #4407): the lent Spirit skills' costume pieces,
	// avatar records under reserved ids (visualChanges.mjs). The costume's
	// own BSR modifiers draw its robe smoke - the rule every item set
	// follows since #4753.
	dress.visualChanges = {};
	dress.spiritItemEffects = spiritItemEffects();
	// One port-only record's entry on every body: modelOf names the resource
	// a body wears; records that share a body and a resource share the set.
	const dressPiece = ( record, modelOf ) => {
		for ( const race of [ "CH", "EU" ] ) {
			for ( const sex of [ "M", "W" ] ) {
				const body = `${race}_${sex}`, paths = [ modelOf( body ) ], key = cacheKey( body, paths );
				if ( !cache.has( key ) ) {
					const donor = chooseDonor( roster, race, sex );
					if ( !donor ) throw Error( `Missing donor ${body}` );
					const entry = {};
					cache.set( key, entry );
					sets.push( {
						entry,
						body,
						donor,
						paths,
						code: record.code,
						key: body + "_" + sha256Hex( key ).slice( 0, 20 ),
						held: false
					} );
				}
				record.bodies[body] = cache.get( key );
			}
		}
	};
	const visualPieces = loadVisualChanges();
	for ( const piece of visualPieces ) {
		const record = { ...piece.record, model: piece.models.M, bodies: {} };
		out[piece.id] = record;
		(dress.visualChanges[piece.skillId] ??= []).push( piece.id );
		// The costume's AnimationName (avatar_nasrun1..3) moves the wearer
		// onto the transformation's own stand, run and wait while it is
		// worn, through the worn-avatar override path (8EADF0) an
		// avataritemdata row takes; those sets come from the later bodies
		// (laterAnimationSets.mjs). The costume replaces every worn avatar,
		// so no other override competes with it.
		if ( piece.animation && piece.animation.toLowerCase() !== "xxx" ) {
			dress.avatarVisualOverrides[piece.id] = {
				animation: piece.animation.toLowerCase(),
				priority: 0,
				additionalBsr: ""
			};
		}
		dressPiece( record, body => body.endsWith( "_M" ) ? piece.models.M : piece.models.W );
	}
	// Port-only (SRO_BERSERK_LOOKS): the Berserk looks' suits, one body each
	// per race and sex (berserkLooks.mjs).
	dress.berserkLooks = {};
	for ( const suit of loadBerserkLooks( rows, dataAssetExists ) ) {
		const record = { ...suit.record, model: suit.models.CH_M, bodies: {} };
		out[suit.id] = record;
		dress.berserkLooks[suit.look] = suit.id;
		dressPiece( record, body => suit.models[body] );
	}
	const stored = await buildItemSets( sets, options );
	console.log(
		`[equipment] ${Object.keys( out ).length} native item mappings; ${sets.length} additional models ` +
			`(${stored} from the action store)`
	);
	await buildDefaultWear( dress );
	// Preserve native enhancement metadata in normal rebuilds as well as focused
	// material publication. Reused and freshly converted weapons share this gate.
	const glowing = equipmentGlowModelIds( out, glows );
	console.log( `[equipment] ${markEventGlowSources( out, glows, rows )} event copies glow like their item` );
	const store = options.store ?? (await openStore());
	try {
		const sharing = await publishItemSets( sets, glowing, glows, store );
		console.log(
			`[equipment] ${sets.length - sharing} models published; ${sharing} more sets share one of them`
		);
	} finally {
		if ( !options.store ) await store.shutdown();
	}
	// A glowing model this pass did not build keeps its published bytes.
	for ( const [asset, ids] of glowing ) {
		await publishBytesAtomically(
			path.join( publicRoot, asset ),
			equipmentGlowGlb( readPublishedAssetBytesSync( asset, publicRoot ), ids, glows )
		);
	}
	await publishMoonlitVariants( out );
	const metadata = { ...dress, equipment: out };
	await publishEquipmentParticleMetadata( metadata );
	dress.specialGlows = metadata.specialGlows;
	dress.enchantSparks = metadata.enchantSparks;
	dress.avatarEffects = { ...metadata.avatarEffects, ...costumeEffects( visualPieces ) };
	return out;
}
