/*
===========================================================================

resources.ts - HUD metadata admission and lifetime

Owns layout and catalogue requests, decoded HUD data and image warm paths.
The UI calls step every frame. Demand permits new requests; completions are
always collected so a hidden HUD cannot retain the shared asset slots.
Dispose cancels any requests still owned by this module.

===========================================================================
*/

import type { HudData } from "../frame/frame-contract";
import { decodePortalCatalog, type PortalCatalog } from "@/engine/foundation/gameplay/portal";
import { decodeTooltipMasteries } from "@/engine/foundation/ui/mastery-tooltip";
import { masteryCosts } from "@/engine/foundation/gameplay/skill-catalog";
import { withdrawalGoldPrices } from "@/engine/foundation/gameplay/withdrawal";
import {
	imageFace,
	isNativeImageUrl,
	nativeImage,
	nativeImageState
} from "@/engine/foundation/assets/native-image-path";
import { tradeGoldBases } from "@/engine/foundation/gameplay/specialty-deal";
import { decodeMallNotify, type MallNotify } from "@/engine/foundation/ui/mall-notify";
import { decodeEventInterface } from "@/engine/foundation/ui/event-interface";
import { optionalRenewalMall, RENEWAL_MALL_CATALOG, type RenewalMallData } from "@/engine/foundation/ui/renewal-mall";
import { COLLECTION_BOOK_CATALOG, optionalCollectionBookCatalog } from "@/engine/foundation/ui/collection-book";
import { type JobExpThresholds, jobExpThresholds } from "@/engine/foundation/gameplay/player-info-job";
import { nativeWindowSections } from "@/engine/foundation/ui/native-window-sections";
import { partyCharacterCountries } from "@/engine/foundation/gameplay/party-matching";
import { createTooltipSkillDecoder } from "@/engine/foundation/ui/skill-tooltip-catalog";
import type { TooltipSkillCatalog } from "@/engine/foundation/ui/skill-tooltip-data";
import { decodeActionSlots, type ActionSlot } from "@/engine/foundation/ui/action-layout";
import { decodeMapLabels, decodeMapIcons, decodeWorldMapLayout, nativeLayout } from "@/engine/foundation/ui/world-map";
import { type LaterPageSet, decodeArenaMap, decodeForgottenWorldMap } from "@/engine/foundation/ui/world-map-arena";
import {
	creationNameRules,
	NAME_FILTER_CHAT,
	NAME_FILTER_GUILD,
	type NameRules
} from "@/engine/foundation/ui/character-create";
import { decodeSkillUi, type SkillUi } from "@/engine/foundation/ui/skill-layout";
import { equipmentSocket } from "@/engine/foundation/ui/inventory-layout";
import { decodeMessageTips, type MessageTip } from "@/engine/foundation/ui/message-tips";
import type { AssetOwner } from "@/engine/contracts/assets";
import { decodeAuthoredLayout, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { decodeCosReferences } from "@/engine/foundation/ui/cos-command";
import { decodeFortressMap } from "@/engine/foundation/gameplay/fortress-map";
import { decodeCommandTable } from "@/engine/foundation/ui/debug-commands";
import { decodeCameraDataRows } from "@/engine/foundation/ui/camera-waypoints";
// Skill catalogue rows decoded per HUD step: about 2.5 ms of a frame, so the
// 27,835-row catalogue settles in under 30 frames.
const TOOLTIP_ROWS_PER_STEP = 1024;
/*
================
catalogueByBytes

The finished catalogue for one admitted skillData buffer, kept while the
buffer lives. The decode is a pure function of the bytes, so a second HUD
admitting the same buffer object (the test fixture serves one buffer per
path per process) reuses it instead of decoding 27,835 rows again. A real
client admits each buffer once, so nothing changes there; the entry dies
with its buffer.
================
*/
const catalogueByBytes = new WeakMap<ArrayBuffer, TooltipSkillCatalog>();
// Index of skillData.json in the resource list following the layouts.
const SKILL_DATA_OFFSET = 8;
const LEVEL_DATA_OFFSET = 11;
// Cache only pure decodes. Layouts warm images and load secondary pages,
// level data sets several owner fields and skills have a sliced decoder.
// The path selects the decoder even if two requests serve the same bytes.
const metadataByBytes = new WeakMap<ArrayBuffer, { path: string; value: unknown; }>();
// Authored button state images: normal, focus, press, disable.
const BUTTON_STATE_SUFFIXES = [ "", "_focus", "_press", "_disable" ] as const;
/*
================
Load
================
*/
type Load = { kind: "idle"; } | { kind: "loading"; id: number; } | { kind: "ready"; value: unknown; } | {
	kind: "decoding";
} | {
	kind: "failed";
	message: string;
} | { kind: "disposed"; };
/*
================
parseHudJson
================
*/
function parseHudJson( bytes: ArrayBuffer ) {
	return JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes ) );
}

type LayoutPage = {
	name: string;
	layout: AuthoredLayout | readonly AuthoredLayout[];
	images: readonly string[];
	withdrawal?: AuthoredLayout;
	price?: AuthoredLayout;
	text?: AuthoredLayout;
};
const pages = new WeakMap<ArrayBuffer, LayoutPage>();

/*
================
layoutPage

Reuse the decoded layout together with its secondary pages and warm
image list. Every HUD still admits its own requests and warms its own art.
================
*/
function layoutPage( bytes: ArrayBuffer, name: string ) {
	const cached = pages.get( bytes );
	if ( cached?.name === name ) return cached;
	const raw = parseHudJson( bytes );
	const images: string[] = [];
	// The publisher expands actual frame and button families, including
	// controls with only two states. Never guess artwork URLs.
	for ( const entry of Object.values( raw.resourcesByDdjPath ?? {} ) as { publicPath?: unknown; }[] ) {
		if ( typeof entry?.publicPath !== "string" || !isNativeImageUrl( entry.publicPath ) ) {
			throw Error( "Invalid HUD image catalogue" );
		}
		images.push( entry.publicPath );
	}
	const layout = name === "ifextquickslot" ?
		[ "Type1", "Type2", "Type3", "Type4", "Option" ].map( section => decodeAuthoredLayout( raw, [ section ] ) ) :
		decodeAuthoredLayout( raw, nativeWindowSections( name ) );
	const page: LayoutPage = { name, layout, images };
	if ( name === "ifskill" ) page.withdrawal = decodeAuthoredLayout( raw, [ "Create", "Withdrawal" ] );
	if ( name === "ifmessagebox" ) {
		// 528670 / 529E00: separate modal constructions. StoreMoney
		// reuses Store names and IDs, so it cannot join the NPC page.
		page.price = decodeAuthoredLayout( raw, [ "MsgBoxStoreMoney" ] );
		page.text = decodeAuthoredLayout( raw, [ "MsgBoxInsertMsg" ] );
	}
	pages.set( bytes, page );
	return page;
}

// Polled requests are children of the existing UI/asset lifetime. Layout and text
// share admission and cancellation; neither can outlive its HUD.
/*
================
createHudResources
================
*/
export function createHudResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string
) {
	const targetNames = [
		"iftargetwindow",
		"iftw_specialmob",
		"iftw_commonenemy",
		"iftw_player",
		"iftw_jobplayer_trijob2",
		"iftw_fortressstructure"
	];
	const windowNames = [
		"ifextquickslotoption",
		"ifpetminiinfo",
		"if_npcwindow",
		"if_npctalk",
		"ifstore",
		"ifitemmall",
		"ifitemmallshop",
		"ifitemmallshopslot",
		"ifitemmallmyinfo",
		"ifitemmalltrunk",
		"ifitemmallinventory",
		"ifitemmalltrunkexpbar",
		"ifpagemanager",
		"ifspincontrol",
		"ifitemmallusepoint",
		"ifitemmallconfirmbuy",
		"ifitemmallconfirmslot",
		"ifmessagebox",
		"ifcommunity",
		"iffriend",
		"iffriendslot",
		"ifletter",
		"ifletterslot",
		"ifletterread",
		"ifletterwrite",
		"ifmultiletter",
		"ifmultiletterslot",
		"ifguild",
		"ifguildmemberslot",
		"ifguildnotifywrite",
		"ifguildnotifycontents",
		"ifguildlevelup",
		"ifguildmasterleave",
		"ifguildmasterleaveslot",
		"ifguildmasterelection",
		"ifguildmasterelectionslot",
		"ifguildpointup",
		"ifguildpositiongrant",
		"ifguildgrantpower",
		"ifguildgrantpowerslot",
		"ifallianceguild",
		"ifguildrelations",
		"ifhostileguild",
		"ifhostileguildslot",
		"ifwarstate",
		"ifguildwar",
		"ifguildwarrequest",
		"ifguildwarconfirm",
		"ifguildwaragree",
		"ifexchange",
		"ifghacha",
		"ifstall",
		"ifchatmodule",
		"ifstallslot",
		"ifstallnetwork",
		"ifstallnetworkslot",
		"ifallianceguildslot",
		"ifcos",
		"ifcosinventory",
		"ifcosinfo",
		"ifcossetup",
		"ifstorageroom",
		"iffortresswarapplywnd",
		"iffortresswarapplywndslot",
		"iffortressbusiness",
		"iffortressbusinessslot",
		"iftaxmanagement",
		"iffortressmap",
		"ifcheckconfirmwnd",
		"iffortressmakeitemwnd",
		"iffortressmakeitemwndslot",
		"ifchangeplayermodel",
		"ifgrantmagicattributewnd",
		"ifnewalchemybox",
		"ifalchemyprocess",
		"ifnewalchemyreinforce",
		"ifaction",
		"ifskillpracticebox",
		"ifskillremovalbox",
		"ifskillwithdrawal",
		"ifquestreward",
		"ifskill",
		"ifskillboard",
		"ifskill_slot",
		"ifskill_mastery",
		"ifquest",
		"ifquestslot",
		"ifquestslotmain",
		"ifquestslotsub",
		"ifquestinfo",
		"ifquestinfoslot",
		"ifpartymatch",
		"ifpartymatchregister",
		"ifpartymatchreqjoin",
		"ifpartyjoinprogress",
		"ifpartymatchauto",
		"ifpartymatchslot",
		"ifsystemwnd",
		"ifmainpopup",
		"ifinventory",
		"ifequipment",
		"ifplayerinfo_trijob2",
		"ifmallnotifywnd",
		"ifjobrank",
		"ifjobrankslot",
		"ifjobcontributionrank",
		"ifjobcontributionrankslot",
		"ifparty",
		"ifapprenticeship",
		"ifapprenticeshipslot",
		"ifapprenticeshiphonorranking",
		"ifapprenticeshiphonorslot",
		"ifapprenticeshipjudge",
		"ifpartyslot",
		"ifsetpartymode",
		"ifoption",
		"ifoption_video",
		"ifoption_audio",
		"ifoption_camera",
		"ifoption_input",
		"ifoption_game",
		"ifgameoptionslot",
		"ifkeyoptionslot",
		"ifvideooptionslot",
		"ifautopotion",
		"ifautopotionslot",
		"ifquickstatewnd",
		"ifquickstatehalfwnd",
		"ifquickpartywnd",
		"ifquickpartyslot",
		"ifblocking",
		"ifchattingblocking",
		"ifwhisperblocking",
		"ifchattingblockingslot",
		"ifwhisperblockingslot",
		"ifcompositeitemwnd",
		"ifwholechat",
		"ifspecialtydeal",
		"ifjobalias",
		"iftimerwnd",
		"ifdurabilityerr",
		"ifeventgate"
	];
	const layouts = [
		"ginterface",
		"ifplayerminiinfo",
		"ifunderbar",
		"ifminimap",
		"ifworldmap",
		"ifchatviewer",
		"ifsystemmessage",
		...targetNames,
		...windowNames,
		"ifextquickslot"
	];
	const paths = [
			...layouts.map( p => "/assets/cif/layouts/" + p + ".json" ),
			"/assets/text/textzonename.en.json",
			"/assets/text/textuisystem.en.json",
			"/assets/text/messagetips.en.json",
			"/assets/data/skillUi.json",
			"/assets/textdata/abusefilter.txt",
			"/assets/data/worldmap-localinfo.json",
			"/assets/text/textdataname.en.json",
			"/assets/data/actionwnddata.json",
			"/assets/data/skillData.json",
			"/assets/text/regioncode.json",
			"/assets/data/characterDataCountry.json",
			"/assets/data/levelData.json",
			"/assets/data/skillMasteryData.json",
			"/assets/data/teleportData.json",
			"/assets/data/cosPresentation.json",
			"/assets/data/mall-notify.json",
			"/assets/config/command.txt",
			"/assets/data/worldmap-mapinfo.json",
			"/assets/data/fortressMap.json",
			"/assets/config/cameradata.json",
			"/assets/data/event-interface.json",
			"/assets/data/event-interface-later.json",
			// Port-only: the renewal mall (import_vsro_renewal_mall.py),
			// absent unless the later client was imported.
			RENEWAL_MALL_CATALOG,
			// Port-only: the Battle Arena's M pages (import_vsro_arena_maps.py),
			// absent unless the later client was imported.
			"/assets/data/later-arena-map.json",
			// The v1.188 Collection Book's catalogue (#4898,
			// temple_talisman_import.py), absent unless SRO_CAP110_TEMPLE
			// staged the book at the asset build.
			COLLECTION_BOOK_CATALOG,
			// The Forgotten World's M pages (import_vsro_arena_maps.py),
			// absent unless the later client was imported.
			"/assets/data/later-forgotten-world-map.json"
		],
		states: Load[] = paths.map( () => ({ kind: "idle" }) );
	let data: HudData | null = null;
	let withdrawalPage: AuthoredLayout = {};
	let stallPricePage: AuthoredLayout = {}, stallTextPage: AuthoredLayout = {};
	let goldPrices: Readonly<Record<number, number>> = {};
	let tradeBases: Readonly<Record<number, number>> = {};
	let jobThresholds: JobExpThresholds = {};
	// The skill catalogue's decode while its state is "decoding", and the
	// buffer it is decoding (the memo key once it finishes).
	let skillDecoder: ReturnType<typeof createTooltipSkillDecoder> | null = null;
	let skillBytes: ArrayBuffer | null = null;
	const warm = new Set<string>();
	// Resolved button families, valid for one admitted HUD data.
	const families: {
		data: HudData | null;
		published: ReadonlySet<string> | null;
		readonly byTexture: Map<string, readonly string[]>;
	} = { data: null, published: null, byTexture: new Map() };
	return {
		/*
		================
		step

		Demand gates admission only. Always collect previously admitted work.
		================
		*/
		step( needed = true ) {
			let changed = false;
			for ( let i = 0; i < states.length; i++ ) {
				const state = states[i]!;
				if ( state.kind === "decoding" ) {
					// The skill catalogue decodes a bounded slice per step: 27,835
					// rows in one frame froze the game for a third of a second.
					try {
						const value = skillDecoder!.step( TOOLTIP_ROWS_PER_STEP );
						if ( value ) {
							if ( skillBytes ) catalogueByBytes.set( skillBytes, value );
							states[i] = { kind: "ready", value };
							skillDecoder = null;
							skillBytes = null;
							changed = true;
						}
					} catch ( e ) {
						states[i] = { kind: "failed", message: String( e ) };
						skillDecoder = null;
						skillBytes = null;
						changed = true;
					}
				} else if ( state.kind === "loading" ) {
					const r = assets.take( state.id );
					if ( r ) {
						changed = true;
						try {
							if (
								(i === layouts.length + 17 || i === layouts.length + 18 ||
									i === layouts.length + 21 || i === layouts.length + 22 ||
									i === layouts.length + 23 || i === layouts.length + 24 ||
									i === layouts.length + 25) &&
								r.kind === "error" &&
								r.absent
							) {
								states[i] = { kind: "ready", value: null };
								continue;
							}
							if ( r.kind !== "bytes" ) throw Error( "HUD resource unavailable: " + paths[i] );
							// Check identity before decoding UTF-8 and parsing the entire skill table.
							if ( i === layouts.length + SKILL_DATA_OFFSET ) {
								const skills = catalogueByBytes.get( r.buffer );
								if ( skills ) {
									states[i] = { kind: "ready", value: skills };
									continue;
								}
								skillDecoder = createTooltipSkillDecoder( parseHudJson( r.buffer ) );
								skillBytes = r.buffer;
								states[i] = { kind: "decoding" };
								continue;
							}
							const path = paths[i]!;
							if ( i < layouts.length ) {
								const page = layoutPage( r.buffer, layouts[i]! );
								if ( page.withdrawal ) withdrawalPage = page.withdrawal;
								if ( page.price ) stallPricePage = page.price;
								if ( page.text ) stallTextPage = page.text;
								for ( const image of page.images ) warm.add( image );
								states[i] = { kind: "ready", value: page.layout };
								continue;
							}
							const pure = i !== layouts.length + LEVEL_DATA_OFFSET;
							const decoded = pure ? metadataByBytes.get( r.buffer ) : undefined;
							if ( decoded?.path === path ) {
								states[i] = { kind: "ready", value: decoded.value };
								continue;
							}
							const raw = i === layouts.length + 4 || i === layouts.length + 16 ?
								null :
								parseHudJson( r.buffer );
							let value: unknown;
							if ( i === layouts.length + 20 || i === layouts.length + 21 ) value = raw;
							else if ( i === layouts.length + 22 ) value = optionalRenewalMall( raw );
							else if ( i === layouts.length + 23 ) value = decodeArenaMap( raw );
							else if ( i === layouts.length + 24 ) value = optionalCollectionBookCatalog( raw );
							else if ( i === layouts.length + 25 ) value = decodeForgottenWorldMap( raw );
							else if ( i === layouts.length + 19 ) value = decodeCameraDataRows( raw );
							else if ( i === layouts.length + 18 ) value = decodeFortressMap( raw );
							else if ( i === layouts.length + 17 ) value = raw;
							else if ( i === layouts.length + 16 ) value = decodeCommandTable( r.buffer );
							else if ( i === layouts.length + 15 ) value = decodeMallNotify( raw );
							else if ( i === layouts.length + 14 ) value = decodeCosReferences( raw );
							else if ( i === layouts.length + 13 ) value = decodePortalCatalog( raw );
							else if ( i === layouts.length + 12 ) value = decodeTooltipMasteries( raw );
							else if ( i === layouts.length + LEVEL_DATA_OFFSET ) {
								value = masteryCosts( raw );
								goldPrices = withdrawalGoldPrices( raw );
								tradeBases = tradeGoldBases( raw );
								jobThresholds = jobExpThresholds( raw );
							} else if ( i === layouts.length + 10 ) value = partyCharacterCountries( raw );
							else if ( i === layouts.length + 7 ) value = decodeActionSlots( raw );
							else if ( i === layouts.length + 5 ) value = raw;
							else if ( i === layouts.length + 4 ) {
								value = [
									creationNameRules( r.buffer ),
									creationNameRules( r.buffer, NAME_FILTER_GUILD ),
									creationNameRules( r.buffer, NAME_FILTER_CHAT )
								];
							} else if ( i === layouts.length + 2 ) value = decodeMessageTips( raw );
							else if ( i === layouts.length + 3 ) value = decodeSkillUi( raw );
							else {
								if (
									!raw?.entries || typeof raw.entries !== "object" || Array.isArray( raw.entries ) ||
									Object.values( raw.entries ).some( v => typeof v !== "string" )
								) throw Error( "Invalid HUD text catalog" );
								value = raw.entries;
							}
							if ( pure ) metadataByBytes.set( r.buffer, { path, value } );
							states[i] = { kind: "ready", value };
						} catch ( e ) {
							states[i] = { kind: "failed", message: String( e ) };
						}
					}
				} else if ( needed && state.kind === "idle" && assets.available() > 0 ) {
					states[i] = {
						kind: "loading",
						id: assets.request(
							new URL( paths[i]!, base ).href,
							i === layouts.length + SKILL_DATA_OFFSET ? 16 << 20 : 4 << 20
						)
					};
				}
			}
			if ( !data && states.every( s => s.kind === "ready" ) ) {
				const values = states.map( s => s.kind === "ready" ? s.value : null );
				// The map pages and overview box first: the icon and label decoders place
				// world-map rows by the overview's origin. Keep both the native and
				// expanded sets so toggling Experimental options switches cleanly.
				const nativeMap = nativeLayout();
				const mapLayout = decodeWorldMapLayout( values[layouts.length + 17] );
				const mapIcons = decodeMapIcons( values[layouts.length + 5], nativeMap );
				const mapLabels = decodeMapLabels(
					values[layouts.length + 5],
					values[layouts.length + 6] as Record<string, string>,
					nativeMap
				);
				const hasExpandedMap = mapLayout.extra.length > 0 ||
					mapLayout.overview.left !== nativeMap.overview.left ||
					mapLayout.overview.top !== nativeMap.overview.top ||
					mapLayout.overview.columns !== nativeMap.overview.columns ||
					mapLayout.overview.rows !== nativeMap.overview.rows;
				const expandedMapIcons = hasExpandedMap ?
					decodeMapIcons( values[layouts.length + 5], mapLayout ) :
					mapIcons;
				const expandedMapLabels = hasExpandedMap ?
					decodeMapLabels(
						values[layouts.length + 5],
						values[layouts.length + 6] as Record<string, string>,
						mapLayout
					) :
					mapLabels;
				data = {
					withdrawalPage,
					stallPricePage,
					stallTextPage,
					withdrawalGoldPrices: goldPrices,
					tradeGoldBases: tradeBases,
					jobExpThresholds: jobThresholds,
					portals: values[layouts.length + 13] as PortalCatalog,
					cosReferences: values[layouts.length + 14] as HudData["cosReferences"],
					fortressMap: values[layouts.length + 18] as HudData["fortressMap"],
					tooltipMasteries: values[layouts.length + 12] as HudData["tooltipMasteries"],
					masteryCosts: values[layouts.length + LEVEL_DATA_OFFSET] as HudData["masteryCosts"],
					extended: values[layouts.length - 1] as readonly AuthoredLayout[],
					countries: values[layouts.length + 10] as HudData["countries"],
					regionCodes: values[layouts.length + 9] as HudData["regionCodes"],
					tooltipSkills: values[layouts.length + SKILL_DATA_OFFSET] as TooltipSkillCatalog,
					mapLayout,
					mapIcons,
					actions: values[layouts.length + 7] as readonly ActionSlot[],
					mapLabels,
					expandedMapIcons,
					expandedMapLabels,
					nameRules: (values[layouts.length + 4] as readonly NameRules[])[0]!,
					guildNameRules: (values[layouts.length + 4] as readonly NameRules[])[1]!,
					chatRules: (values[layouts.length + 4] as readonly NameRules[])[2]!,
					skillUi: values[layouts.length + 3] as SkillUi,
					popupArt: {
						tab: nativeImage( "Media/interface/ifcommon/com_tab_on.ddj" ),
						blocked: nativeImage( "Media/interface/pet/pt_block.ddj" ),
						portrait: nativeImage( "Media/interface/party/pt_face.ddj" ),
						sockets: {}
					},
					warmPaths: [],
					windows: Object.fromEntries(
						windowNames.map( ( name, i ) => [ name, values[7 + targetNames.length + i] as AuthoredLayout ] )
					),
					tips: values[layouts.length + 2] as readonly MessageTip[],
					mallNotify: values[layouts.length + 15] as MallNotify,
					eventInterface: decodeEventInterface(
						values[layouts.length + 20],
						values[layouts.length + 21]
					),
					renewalMall: values[layouts.length + 22] as RenewalMallData | null,
					arenaMap: values[layouts.length + 23] as LaterPageSet | null,
					forgottenWorldMap: values[layouts.length + 25] as LaterPageSet | null,
					collectionBook: values[layouts.length + 24] as HudData["collectionBook"],
					commandTable: values[layouts.length + 16] as ReadonlyMap<string, number>,
					cameraDataRows: values[layouts.length + 19] as HudData["cameraDataRows"],
					targets: Object.fromEntries(
						targetNames.map( ( name, i ) => [ name, values[7 + i] as AuthoredLayout ] )
					),
					root: values[0] as AuthoredLayout,
					player: values[1] as AuthoredLayout,
					bar: values[2] as AuthoredLayout,
					minimap: values[3] as AuthoredLayout,
					map: values[4] as AuthoredLayout,
					chat: values[5] as AuthoredLayout,
					status: values[6] as AuthoredLayout,
					zones: values[layouts.length] as HudData["zones"],
					strings: {
						...values[layouts.length + 6] as HudData["strings"],
						...values[layouts.length + 1] as HudData["strings"]
					}
				};
				const sockets = Object.fromEntries(
					Object.values( data.windows.ifequipment! ).filter( node => node.id >= 100 && node.id <= 112 ).map(
						node => [
							node.id - 100,
							nativeImage(
								"Media/interface/equipment/equip_slot_" +
									equipmentSocket( node.id - 100 ) + ".ddj"
							)
						]
					)
				);
				const popupArt = { ...data.popupArt, sockets };
				data = {
					...data,
					popupArt,
					warmPaths: [
						...warm,
						nativeImage( "Media/icon/icon_disable.ddj" ),
						nativeImage( "Media/icon/icon_item_broken.ddj" ),
						nativeImage( "Media/icon/icon_item_warning.ddj" ),
						...[ "", "_focus", "_press" ].map( state =>
							nativeImageState( "Media/interface/skill/skl_button_up.ddj", state )
						),
						// The reverse return box's buttons (52F460 types 0x21 and
						// 0x24); no layout names them, so their states are listed.
						...[ "", "_focus", "_press" ].map( state =>
							nativeImageState( "Media/interface/ifcommon/com_return_button.ddj", state )
						),
						...[ "h", "v" ].flatMap( axis =>
							[ "", "_focus", "_press" ].map( state =>
								nativeImageState( "Media/interface/quick_slot/qsl_" + axis + "close_button.ddj", state )
							)
						),
						nativeImage( "Media/interface/party/pt_hp_disable.ddj" ),
						nativeImage( "Media/interface/party/pt_mp_disable.ddj" ),
						popupArt.tab,
						popupArt.blocked,
						popupArt.portrait,
						...Object.values( sockets ),
						// The renewal Item Mall is the desktop mall and no authored
						// layout above names its art, so its catalogue's own image
						// list is warm too: F10 opened it only after every one of
						// those images had decoded on demand.
						...(data.renewalMall?.images ?? [])
					]
				};
				changed = true;
			}
			return changed;
		},
		/*
		================
		settling

		True while an admitted catalogue is still decoding in bounded steps.
		================
		*/
		settling: () => skillDecoder !== null,
		/*
		================
		data
		================
		*/
		data: () => data,
		/*
		================
		buttonFamily

		The four state images of an authored button (normal, focus, press,
		disable). A state image the HUD does not publish falls back to the
		normal one. Buttons draw every frame, so each family is resolved once
		per admitted HUD data.
		================
		*/
		buttonFamily( texture: string ): readonly string[] {
			if ( families.data !== data ) {
				families.data = data;
				families.published = data ? new Set( data.warmPaths ) : null;
				families.byTexture.clear();
			}
			let family = families.byTexture.get( texture );
			if ( !family ) {
				const published = families.published;
				family = BUTTON_STATE_SUFFIXES.map( suffix => {
					const path = imageFace( texture, suffix );
					return suffix && published && !published.has( path ) ? texture : path;
				} );
				families.byTexture.set( texture, family );
			}
			return family;
		},
		/*
		================
		error
		================
		*/
		error: () => states.find( s => s.kind === "failed" )?.message ?? null,
		/*
		================
		dispose

		Release owned children and pending work before discarding local state.
		================
		*/
		dispose() {
			for ( let i = 0; i < states.length; i++ ) {
				const s = states[i]!;
				if ( s.kind === "loading" ) assets.cancel( s.id );
				states[i] = { kind: "disposed" };
			}
			data = null;
			skillDecoder = null;
			warm.clear();
			families.data = null;
			families.published = null;
			families.byTexture.clear();
		}
	};
}
