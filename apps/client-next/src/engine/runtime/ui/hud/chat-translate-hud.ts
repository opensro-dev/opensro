/*
===========================================================================

chat-translate-hud.ts - browser on-device chat translation manager

Port-only, custom. Uses the browser's built-in LanguageDetector and
Translator Web APIs (Chrome/Edge 138+) to translate incoming player chat
on-device with zero external API calls, caching results per line and
letting the player toggle any translated line back to its original text.

Chrome requires a user gesture the first time a "downloadable" language
pack is created. Clicking Confirm in Experimental warms the detector, and
any incoming message whose language pack is not yet downloaded displays a
clickable [Translate XX] badge that downloads the pack on click and then
auto-translates that language from then on.

===========================================================================
*/

import type { ChatLine } from "@/engine/contracts/gameplay";
import {
	type ChatLineTranslation,
	type ChatTranslateLanguage,
	isTranslatableChatLine,
	maskChatLinkMarkers,
	normalizeLanguageCode,
	restoreChatLinkMarkers
} from "@/engine/foundation/ui/chat-translate";

const MAX_CACHED_TEXTS = 250;
const MAX_CONCURRENT = 3;
const MIN_DETECT_CONFIDENCE = 0.35;

export interface BrowserLanguageDetection {
	readonly detectedLanguage?: string;
	readonly confidence?: number;
}

export interface BrowserLanguageDetector {
	detect( text: string ): Promise<readonly BrowserLanguageDetection[]>;
}

export interface BrowserTranslator {
	translate( text: string ): Promise<string>;
}

export interface BrowserTranslatorApi {
	availability( options: { readonly sourceLanguage: string; readonly targetLanguage: string; } ): Promise<string>;
	create( options: {
		readonly sourceLanguage: string;
		readonly targetLanguage: string;
	} ): Promise<BrowserTranslator>;
}

export interface BrowserLanguageDetectorApi {
	availability(): Promise<string>;
	create(): Promise<BrowserLanguageDetector>;
}

export interface ChatTranslateApi {
	readonly detector?: BrowserLanguageDetectorApi;
	readonly translator?: BrowserTranslatorApi;
}

export interface ChatTranslateHudDeps {
	readonly onUpdate: () => void;
	readonly api?: ChatTranslateApi;
}

function browserTranslateApi(): ChatTranslateApi {
	const g = globalThis as Record<string, unknown>;
	const detector = g.LanguageDetector as BrowserLanguageDetectorApi | undefined;
	const translator = g.Translator as BrowserTranslatorApi | undefined;
	return {
		detector: detector && typeof detector.create === "function" && typeof detector.availability === "function" ?
			detector :
			undefined,
		translator: translator && typeof translator.create === "function" &&
				typeof translator.availability === "function" ?
			translator :
			undefined
	};
}

function trimMap<K, V>( map: Map<K, V>, limit: number ) {
	while ( map.size > limit ) {
		const first = map.keys().next();
		if ( first.done ) break;
		map.delete( first.value );
	}
}

/*
================
createChatTranslateHud
================
*/
export function createChatTranslateHud( deps: ChatTranslateHudDeps ) {
	const api = deps.api ?? browserTranslateApi();
	let activeLines: readonly ChatLine[] | undefined;
	let activeTarget: ChatTranslateLanguage = "en";
	let rev = 0;
	let generation = 0;
	let inFlight = 0;
	let downloading = false;
	let lastError = "";
	let detectorPromise: Promise<BrowserLanguageDetector | null> | null = null;
	const translatorPromises = new Map<string, Promise<BrowserTranslator | null>>();
	const translations = new Map<number, ChatLineTranslation>();
	const rawTexts = new Map<number, string>();
	const skipped = new Set<number>();
	const pending = new Set<number>();
	const queue: { readonly sequence: number; readonly text: string; readonly target: ChatTranslateLanguage; }[] = [];
	const textCache = new Map<string, { readonly translated: string; readonly sourceLanguage: string; } | null>();

	function supported(): boolean {
		return Boolean( api.detector && api.translator );
	}

	function bump() {
		rev++;
		deps.onUpdate();
	}

	function setDownloading( active: boolean ) {
		if ( downloading === active ) return;
		downloading = active;
		bump();
	}

	function errorText( error: unknown ): string {
		if ( error instanceof Error ) return error.message || error.name;
		return typeof error === "string" ? error : "Model download unavailable in this browser.";
	}

	function createDetectorNow(): Promise<BrowserLanguageDetector | null> {
		if ( !api.detector ) return Promise.resolve( null );
		if ( !detectorPromise ) {
			const detectorApi = api.detector;
			lastError = "";
			setDownloading( true );
			detectorPromise = detectorApi.create().catch( err => {
				detectorPromise = null;
				lastError = errorText( err );
				return null;
			} ).finally( () => {
				setDownloading( false );
			} );
		}
		return detectorPromise;
	}

	function getDetector( allowDownload: boolean ): Promise<BrowserLanguageDetector | null | "download"> {
		if ( !api.detector ) return Promise.resolve( null );
		if ( detectorPromise ) return detectorPromise;
		if ( allowDownload ) return createDetectorNow();
		const detectorApi = api.detector;
		return detectorApi.availability().then<BrowserLanguageDetector | null | "download">( status => {
			if ( status === "unavailable" ) return null;
			if ( status === "downloadable" ) return "download";
			return createDetectorNow();
		} ).catch( () => null );
	}

	function createTranslatorNow(
		sourceLanguage: string,
		targetLanguage: ChatTranslateLanguage
	): Promise<BrowserTranslator | null> {
		if ( !api.translator ) return Promise.resolve( null );
		const pairKey = sourceLanguage + "->" + targetLanguage;
		let promise = translatorPromises.get( pairKey );
		if ( !promise ) {
			const translatorApi = api.translator;
			lastError = "";
			setDownloading( true );
			promise = translatorApi.create( { sourceLanguage, targetLanguage } ).catch( err => {
				translatorPromises.delete( pairKey );
				lastError = errorText( err );
				return null;
			} ).finally( () => {
				setDownloading( false );
			} );
			translatorPromises.set( pairKey, promise );
		}
		return promise;
	}

	function getTranslator(
		sourceLanguage: string,
		targetLanguage: ChatTranslateLanguage,
		allowDownload: boolean
	): Promise<BrowserTranslator | null | "download"> {
		if ( !api.translator ) return Promise.resolve( null );
		const pairKey = sourceLanguage + "->" + targetLanguage;
		const existing = translatorPromises.get( pairKey );
		if ( existing ) return existing;
		if ( allowDownload ) return createTranslatorNow( sourceLanguage, targetLanguage );
		const translatorApi = api.translator;
		return translatorApi.availability( { sourceLanguage, targetLanguage } ).then<
			BrowserTranslator | null | "download"
		>( status => {
			if ( status === "unavailable" ) return null;
			if ( status === "downloadable" ) return "download";
			return createTranslatorNow( sourceLanguage, targetLanguage );
		} ).catch( () => null );
	}

	/*
	================
	currentLine

	Drop late results for disabled or evicted messages.
	================
	*/
	function currentLine( gen: number, sequence: number, rawText: string ) {
		return gen === generation && rawTexts.get( sequence ) === rawText;
	}

	function applyTranslated(
		sequence: number,
		rawText: string,
		source: string,
		target: ChatTranslateLanguage,
		translatedRaw: string,
		count: number,
		gen: number
	) {
		if ( !currentLine( gen, sequence, rawText ) ) return;
		const cacheKey = target + "\0" + rawText;
		const restored = restoreChatLinkMarkers( translatedRaw.trim(), count );
		if ( !restored || restored.toLowerCase() === rawText.trim().toLowerCase() ) {
			textCache.set( cacheKey, null );
			trimMap( textCache, MAX_CACHED_TEXTS );
			translations.delete( sequence );
			skipped.add( sequence );
			bump();
			return;
		}
		textCache.set( cacheKey, { translated: restored, sourceLanguage: source } );
		trimMap( textCache, MAX_CACHED_TEXTS );
		translations.set( sequence, {
			translated: restored,
			sourceLanguage: source,
			targetLanguage: target,
			showOriginal: false,
			state: "ready"
		} );
		bump();
	}

	function translateOne(
		sequence: number,
		rawText: string,
		target: ChatTranslateLanguage,
		gen: number
	): Promise<void> {
		const cacheKey = target + "\0" + rawText;
		if ( textCache.has( cacheKey ) ) {
			const cached = textCache.get( cacheKey );
			if ( !currentLine( gen, sequence, rawText ) ) return Promise.resolve();
			if ( cached ) {
				translations.set( sequence, {
					translated: cached.translated,
					sourceLanguage: cached.sourceLanguage,
					targetLanguage: target,
					showOriginal: false,
					state: "ready"
				} );
				bump();
			} else {
				skipped.add( sequence );
			}
			return Promise.resolve();
		}
		const { masked, count } = maskChatLinkMarkers( rawText );
		return getDetector( false ).then( detector => {
			if ( !currentLine( gen, sequence, rawText ) ) return;
			if ( detector === "download" ) {
				translations.set( sequence, {
					translated: "",
					sourceLanguage: "",
					targetLanguage: target,
					showOriginal: true,
					state: "download"
				} );
				bump();
				return;
			}
			if ( !detector ) return;
			return detector.detect( masked ).catch( () => [] as readonly BrowserLanguageDetection[] ).then(
				detected => {
					if ( !currentLine( gen, sequence, rawText ) ) return;
					const best = detected[0];
					const source = best?.detectedLanguage ? normalizeLanguageCode( best.detectedLanguage ) : "";
					const confidence = best?.confidence ?? 0;
					if ( !source || source === "und" || confidence < MIN_DETECT_CONFIDENCE || source === target ) {
						textCache.set( cacheKey, null );
						trimMap( textCache, MAX_CACHED_TEXTS );
						skipped.add( sequence );
						return;
					}
					return getTranslator( source, target, false ).then( translator => {
						if ( !currentLine( gen, sequence, rawText ) ) return;
						if ( translator === "download" ) {
							translations.set( sequence, {
								translated: "",
								sourceLanguage: source,
								targetLanguage: target,
								showOriginal: true,
								state: "download"
							} );
							bump();
							return;
						}
						if ( !translator ) {
							skipped.add( sequence );
							return;
						}
						return translator.translate( masked ).catch( () => "" ).then( translatedRaw => {
							applyTranslated( sequence, rawText, source, target, translatedRaw, count, gen );
						} );
					} );
				}
			);
		} );
	}

	function pump() {
		while ( inFlight < MAX_CONCURRENT && queue.length > 0 ) {
			const job = queue.shift()!;
			const gen = generation;
			inFlight++;
			translateOne( job.sequence, job.text, job.target, gen ).finally( () => {
				if ( gen === generation ) pending.delete( job.sequence );
				inFlight--;
				pump();
			} );
		}
	}

	function requeueWaiting( sourceFilter: string ) {
		for ( const [seq, entry] of translations.entries() ) {
			if ( entry.state !== "download" && entry.state !== "downloading" ) continue;
			if ( sourceFilter && entry.sourceLanguage !== sourceFilter ) continue;
			const rawText = rawTexts.get( seq );
			if ( !rawText || pending.has( seq ) ) continue;
			pending.add( seq );
			queue.push( { sequence: seq, text: rawText, target: activeTarget } );
		}
		if ( queue.length > 0 ) pump();
	}

	/*
	================
	retainLines

	Keep only the worker's bounded log. Invalidate recycled sequences.
	================
	*/
	function retainLines( lines: readonly ChatLine[] ) {
		if ( lines === activeLines ) return;
		const live = new Set( lines.map( line => line.sequence ) );
		for ( const line of lines ) {
			if ( line.sequence === undefined || !rawTexts.has( line.sequence ) ) continue;
			if ( rawTexts.get( line.sequence ) !== line.text || !isTranslatableChatLine( line ) ) clearLines();
		}
		activeLines = lines;
		for ( const seq of skipped ) if ( !live.has( seq ) ) skipped.delete( seq );
		for ( const seq of rawTexts.keys() ) {
			if ( live.has( seq ) ) continue;
			rawTexts.delete( seq );
			translations.delete( seq );
			pending.delete( seq );
		}
		for ( let i = queue.length - 1; i >= 0; i-- ) {
			if ( !live.has( queue[i]!.sequence ) ) queue.splice( i, 1 );
		}
	}

	function clearLines() {
		activeLines = undefined;
		rev++;
		textCache.clear();
		generation++;
		translations.clear();
		rawTexts.clear();
		skipped.clear();
		pending.clear();
		queue.length = 0;
	}

	return {
		supported,
		warmDetector() {
			if ( !supported() ) return;
			const gen = generation;
			createDetectorNow().then( detector => {
				if ( detector && gen === generation ) requeueWaiting( "" );
			} );
		},
		statusText(): string {
			if ( !supported() ) return "Requires Chrome/Edge 138+ built-in Translator API.";
			if ( downloading ) return "Downloading browser language pack...";
			if ( lastError ) return lastError;
			return "";
		},
		revision(): number {
			return rev;
		},
		sync(
			lines: readonly ChatLine[],
			enabled: boolean,
			targetLanguage: ChatTranslateLanguage
		): ReadonlyMap<number, ChatLineTranslation> | undefined {
			if ( !enabled || !supported() || !lines.length ) {
				if ( activeLines ) clearLines();
				return undefined;
			}
			if ( targetLanguage !== activeTarget ) {
				activeTarget = targetLanguage;
				clearLines();
			}
			retainLines( lines );
			for ( const line of lines ) {
				const seq = line.sequence;
				if ( seq === undefined || translations.has( seq ) || skipped.has( seq ) || pending.has( seq ) ) {
					continue;
				}
				if ( !isTranslatableChatLine( line ) ) continue;
				rawTexts.set( seq, line.text );
				const cacheKey = targetLanguage + "\0" + line.text;
				if ( textCache.has( cacheKey ) ) {
					const cached = textCache.get( cacheKey );
					if ( cached ) {
						translations.set( seq, {
							translated: cached.translated,
							sourceLanguage: cached.sourceLanguage,
							targetLanguage,
							showOriginal: false,
							state: "ready"
						} );
					} else {
						skipped.add( seq );
					}
					continue;
				}
				pending.add( seq );
				queue.push( { sequence: seq, text: line.text, target: targetLanguage } );
			}
			if ( queue.length > 0 ) pump();
			return translations;
		},
		toggleOriginal( sequence: number ): boolean {
			const entry = translations.get( sequence );
			if ( !entry ) return false;
			if ( entry.state === "downloading" ) return true;
			if ( entry.state === "download" ) {
				const gen = generation;
				const src = entry.sourceLanguage;
				if ( !src ) {
					for ( const [seq, item] of translations.entries() ) {
						if ( item.state === "download" && !item.sourceLanguage ) {
							translations.set( seq, { ...item, state: "downloading" } );
						}
					}
					bump();
					createDetectorNow().then( detector => {
						if ( gen !== generation ) return;
						if ( detector ) {
							requeueWaiting( "" );
						} else {
							for ( const [seq, item] of translations.entries() ) {
								if ( item.state === "downloading" && !item.sourceLanguage ) {
									translations.set( seq, {
										...item,
										state: "download",
										error: lastError || undefined
									} );
								}
							}
							bump();
						}
					} );
					return true;
				}
				for ( const [seq, item] of translations.entries() ) {
					if ( item.state === "download" && item.sourceLanguage === src ) {
						translations.set( seq, { ...item, state: "downloading" } );
					}
				}
				bump();
				createTranslatorNow( src, entry.targetLanguage ).then( translator => {
					if ( gen !== generation ) return;
					if ( translator ) {
						requeueWaiting( src );
					} else {
						for ( const [seq, item] of translations.entries() ) {
							if ( item.state === "downloading" && item.sourceLanguage === src ) {
								translations.set( seq, { ...item, state: "download", error: lastError || undefined } );
							}
						}
						bump();
					}
				} );
				return true;
			}
			translations.set( sequence, { ...entry, showOriginal: !entry.showOriginal } );
			bump();
			return true;
		},
		reset() {
			clearLines();
		}
	};
}
