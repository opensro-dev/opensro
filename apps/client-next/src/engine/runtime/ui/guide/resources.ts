/*
===========================================================================

resources.ts - guide and quest presentation resources

Owns the guide catalogues, authored layouts and derived quest rows. Demand
controls request admission; step continues collecting results when the guide
is hidden. Gameplay eligibility remains outside this presentation owner.

===========================================================================
*/

import { decodeQuestPresentation, type QuestPresentation } from "@/engine/foundation/ui/quest-presentation";
import {
	decodeQuestGuide,
	questGuideRows,
	type QuestGuideCatalog,
	type QuestGuideRow
} from "@/engine/foundation/ui/quest-guide";
import { generalGuideArticles, type GuideArticle } from "@/engine/foundation/ui/guide-catalog";
import { jobWarGuides, type JobWarGuides } from "@/engine/foundation/ui/job-war-guide";
import { NATIVE_LEVEL_CAP } from "@/engine/foundation/gameplay/level-cap";
import type { AssetOwner } from "@/engine/contracts/assets";
import { decodeAuthoredLayout, type AuthoredLayout } from "@/engine/foundation/ui/authored-layout";
import { guideTokens, type GuideToken } from "@/engine/foundation/ui/guide-content";
import { iconPath } from "@/engine/foundation/ui/icon";
import { isNativeImageUrl, nativeImage } from "@/engine/foundation/assets/native-image-path";
const IMAGE_ROOT = "Media/interface/";
// These controls are assembled by the native guide at runtime, outside CIF layouts.
const GUIDE_ARTWORK = {
	side: nativeImage( IMAGE_ROOT + "guide/gd_side_tab.ddj" ),
	expanded: nativeImage( IMAGE_ROOT + "ifcommon/com_side_button.ddj" ),
	collapsed: nativeImage( IMAGE_ROOT + "ifcommon/com_side02_button.ddj" ),
	tabOn: nativeImage( IMAGE_ROOT + "ifcommon/com_tab_on.ddj" ),
	tabOff: nativeImage( IMAGE_ROOT + "ifcommon/com_tab_off.ddj" ),
	group: nativeImage( IMAGE_ROOT + "guide/gd_index.ddj" ),
	article: nativeImage( IMAGE_ROOT + "guide/gd_contents.ddj" ),
	event: nativeImage( IMAGE_ROOT + "guide/gd_contents_event.ddj" ),
	selected: nativeImage( IMAGE_ROOT + "guide/gd_contents_lamp.ddj" ),
	groupOpen: nativeImage( IMAGE_ROOT + "guide/gd_index_button_open.ddj" ),
	groupClosed: nativeImage( IMAGE_ROOT + "guide/gd_index_button_close.ddj" )
} as const;

/*
================
Load
================
*/
type Load = { kind: "idle"; } | { kind: "loading"; id: number; } | { kind: "ready"; value: object; } | {
	kind: "failed";
	message: string;
} | { kind: "disposed"; };
export type GuideData = {
	warmPaths: readonly string[];
	artwork: typeof GUIDE_ARTWORK;
	questPresentation: QuestPresentation;
	menu: AuthoredLayout;
	quests: QuestGuideCatalog;
	mentor: AuthoredLayout;
	mentorSlot: AuthoredLayout;
	strings: Readonly<Record<string, string>>;
	general: readonly GuideArticle[];
	// Port-only Job War category, shown only when the shard runs it (job-war-guide.ts).
	jobWar: JobWarGuides;
	caption: string;
	layout: AuthoredLayout;
	articles: readonly {
		id: number;
		title: string;
		tokens: readonly GuideToken[];
		european: readonly GuideToken[] | null;
	}[];
};

// A guide depends on every input in path order and the published cap.
// Weak keys keep a changed help file or quest table from reusing a stale
// guide. Requests, failures and the player's quest selection stay local.
type GuideNode = {
	children?: WeakMap<object, GuideNode>;
	decoded?: { cap: number; data: GuideData; };
};
const root: GuideNode = {};
const parsed = new WeakMap<ArrayBuffer, object>();

/*
================
guideSource
================
*/
function guideSource( bytes: ArrayBuffer ): object {
	const cached = parsed.get( bytes );
	if ( cached ) return cached;
	const value = JSON.parse( new TextDecoder( "utf-8", { fatal: true } ).decode( bytes ) );
	if ( !value || typeof value !== "object" ) throw Error( "Invalid guide metadata" );
	parsed.set( bytes, value );
	return value;
}

/*
================
guideNode
================
*/
function guideNode( sources: readonly object[] ) {
	let node = root;
	for ( const source of sources ) {
		const children: WeakMap<object, GuideNode> = node.children ??= new WeakMap();
		let child = children.get( source );
		if ( !child ) {
			child = {};
			children.set( source, child );
		}
		node = child;
	}
	return node;
}
/*
================
createGuideResources
================
*/
export function createGuideResources(
	assets: Pick<AssetOwner, "available" | "request" | "take" | "cancel">,
	base: string
) {
	const paths = [
		"/assets/cif/layouts/ifgameguide.json",
		"/assets/data/event-guide-catalog.json",
		"/assets/text/texthelp.en.json",
		"/assets/text/textuisystem.en.json",
		"/assets/cif/layouts/ifmentormatch.json",
		"/assets/cif/layouts/ifmentormatchslot.json",
		"/assets/data/questData.json",
		"/assets/cif/layouts/ifggmenu.json"
	];
	const states: Load[] = paths.map( () => ({ kind: "idle" }) );
	let data: GuideData | null = null,
		error: string | null = null;
	let questKey = "", questRows: readonly QuestGuideRow[] = [];
	// The configured level cap the session last published (level-cap.ts);
	// absent means the native cap, as with every GameplayState field.
	let knownCap: number | undefined;
	return {
		/*
		================
		quests
		================
		*/
		quests( level: number, active: readonly number[], completed: readonly number[] ) {
			if ( !data ) return [];
			const key = JSON.stringify( [ level, active, completed ] );
			if ( key !== questKey ) {
				questRows = questGuideRows( data.quests, level, active, completed );
				questKey = key;
			}
			return questRows;
		},
		/*
		================
		step

		Demand gates admission only. Always collect previously admitted work.
		The catalog decodes against the session's latest published level cap
		(#1749): the validator refuses rows past it, and the worker has
		published the world-entry cap before the guide is ever needed.
		================
		*/
		step( needed = true, levelCap?: number ) {
			if ( levelCap !== undefined ) knownCap = levelCap;
			let changed = false;
			for ( let i = 0; i < states.length; i++ ) {
				const s = states[i]!;
				if ( s.kind === "loading" ) {
					const r = assets.take( s.id );
					if ( r ) {
						changed = true;
						try {
							if ( r.kind !== "bytes" ) throw Error( "Guide metadata unavailable" );
							states[i] = {
								kind: "ready",
								value: guideSource( r.buffer )
							};
						} catch ( e ) {
							states[i] = { kind: "failed", message: String( e ) };
							error = String( e );
						}
					}
				} else if ( needed && s.kind === "idle" && assets.available() > 0 ) {
					states[i] = { kind: "loading", id: assets.request( new URL( paths[i]!, base ).href, 4 << 20 ) };
				}
			}
			if ( !data && !error && states.every( s => s.kind === "ready" ) ) {
				try {
					const values = states.map( s => s.value );
					const node = guideNode( values );
					const cap = knownCap ?? NATIVE_LEVEL_CAP;
					if ( node.decoded?.cap === cap ) {
						data = node.decoded.data;
						return true;
					}
					const layout = decodeAuthoredLayout( values[0] );
					const catalog = values[1] as {
							eventRowsByState?: Record<
								string,
								{
									id?: unknown;
									menuKey?: unknown;
									englishContent?: unknown;
									englishEuropeanContent?: unknown;
								}
							>;
						},
						help = values[2] as { entries?: Record<string, unknown>; };
					if ( !catalog?.eventRowsByState || !help?.entries ) throw Error( "Invalid guide catalogs" );
					const articles = Object.entries( catalog.eventRowsByState ).map( ( [key, row] ) => {
						const id = Number( key );
						if (
							!Number.isInteger( id ) || id < 1 || id > 21 || row.id !== 50000 + id ||
							typeof row.menuKey !== "string" || typeof row.englishContent !== "string" ||
							typeof help.entries![row.menuKey] !== "string"
						) throw Error( "Invalid guide article" );
						const europeanKey = id === 1 ?
							"SRO_GGW_EVE_WELCOME_EUROPE" :
							id === 3 ?
							"SRO_GGW_EVE_WEARARMOR_EUROPE" :
							id === 13 ?
							"SRO_GGW_EVE_JOBCHOICE_EUROPE" :
							null;
						const european = europeanKey ? row.englishEuropeanContent : row.englishContent;
						if ( typeof european !== "string" ) throw Error( "Missing European guide branch" );
						return {
							id,
							title: help.entries![row.menuKey] as string,
							tokens: guideTokens( row.englishContent ),
							european: european ? guideTokens( european ) : null
						};
					} );
					if ( articles.length !== 21 || !layout.GDR_GUIDE_DATA_PML || !layout.GDR_GUIDE_PAPER ) {
						throw Error( "Incomplete guide resources" );
					}
					const caption = (values[3] as { entries?: Record<string, unknown>; })?.entries?.UIIT_STT_HELP;
					if ( typeof caption !== "string" || !caption ) throw Error( "Missing guide caption" );
					const strings = (values[3] as { entries: Record<string, string>; }).entries;
					if ( Object.values( strings ).some( v => typeof v !== "string" ) ) {
						throw Error( "Invalid guide text" );
					}
					const general = generalGuideArticles( values[1], help.entries );
					const warm = new Set<string>( Object.values( GUIDE_ARTWORK ) );
					// Authored controls and article images share the same decoded UI lifetime.
					for ( const index of [ 0, 4, 5, 7 ] ) {
						const source = values[index] as {
							resourcesByDdjPath?: Record<string, { publicPath?: unknown; }>;
						};
						for ( const row of Object.values( source.resourcesByDdjPath ?? {} ) ) {
							if (
								typeof row.publicPath !== "string" || !isNativeImageUrl( row.publicPath )
							) throw Error( "Invalid guide image catalogue" );
							warm.add( row.publicPath );
						}
					}
					for (
						const tokens of [
							...general.map( row => row.tokens ),
							...articles.flatMap( row => [ row.tokens, row.european ?? [] ] )
						]
					) {
						for ( const token of tokens ) if ( token.kind === "image" ) warm.add( token.path );
					}
					// The reward window's choice icons warm with the rest of
					// the quest art (#3920): each pickable item's native icon
					// path, resolved by iconPath exactly as the window draws it.
					const rewardBlocks =
						(values[6] as { rewards?: Record<string, { choices?: { icon?: unknown; }[]; }>; }).rewards ??
							{};
					for ( const block of Object.values( rewardBlocks ) ) {
						for ( const choice of block.choices ?? [] ) {
							const icon = typeof choice.icon === "string" ? iconPath( choice.icon ) : null;
							if ( icon ) warm.add( icon );
						}
					}
					data = {
						warmPaths: [ ...warm ],
						artwork: GUIDE_ARTWORK,
						questPresentation: decodeQuestPresentation( values[6] ),
						menu: decodeAuthoredLayout( values[7] ),
						quests: decodeQuestGuide( values[1], values[6], cap ),
						mentor: decodeAuthoredLayout( values[4] ),
						mentorSlot: decodeAuthoredLayout( values[5] ),
						strings,
						general,
						jobWar: jobWarGuides(),
						caption,
						layout,
						articles
					};
					node.decoded = { cap, data };
					changed = true;
				} catch ( e ) {
					error = String( e );
					changed = true;
				}
			}
			return changed;
		},
		/*
		================
		data
		================
		*/
		data: () => data, /*
================
error
================
		*/
		error: () => error,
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
			questKey = "";
			questRows = [];
			knownCap = undefined;
		}
	};
}
