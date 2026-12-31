/*
===========================================================================

chat-translate.ts - on-device chat translation preferences and formatting

Port-only, custom. Pure language catalogue, translatable-channel rules,
item-link marker preservation, inline translation badge, and hover help
text for browser built-in chat translation (hud/chat-translate-hud.ts).

===========================================================================
*/

import type { ChatLine } from "@/engine/contracts/gameplay";
import { CHAT_LINK_MARKER } from "@/engine/foundation/gameplay/chat-item-links";

export const CHAT_TRANSLATE_CONTROL_PREFIX = "chat-translate:";
export const CHAT_TRANSLATE_BADGE_COLOR = 0x7fd8ff;

export const CHAT_TRANSLATE_LANGUAGES = [
	{ code: "en", label: "English" },
	{ code: "tr", label: "Turkish" },
	{ code: "de", label: "German" },
	{ code: "es", label: "Spanish" },
	{ code: "pt", label: "Portuguese" },
	{ code: "fr", label: "French" },
	{ code: "it", label: "Italian" },
	{ code: "pl", label: "Polish" },
	{ code: "ru", label: "Russian" },
	{ code: "ar", label: "Arabic" },
	{ code: "zh", label: "Chinese" },
	{ code: "ja", label: "Japanese" },
	{ code: "ko", label: "Korean" },
	{ code: "vi", label: "Vietnamese" },
	{ code: "nl", label: "Dutch" }
] as const;

export type ChatTranslateLanguage = (typeof CHAT_TRANSLATE_LANGUAGES)[number]["code"];

export const CHAT_TRANSLATE_LANGUAGE_DEFAULT: ChatTranslateLanguage = "en";

const PLAYER_CHAT_CHANNELS = [ 1, 2, 4, 5, 6, 11, 16 ] as const;
const MIN_TRANSLATABLE_LETTERS = 2;

/*
================
ChatLineTranslation
================
*/
export interface ChatLineTranslation {
	readonly translated: string;
	readonly sourceLanguage: string;
	readonly targetLanguage: ChatTranslateLanguage;
	readonly showOriginal: boolean;
	readonly state?: "ready" | "download" | "downloading";
	readonly error?: string;
}

/*
================
parseChatTranslateLanguage
================
*/
export function parseChatTranslateLanguage( value: unknown ): ChatTranslateLanguage {
	if ( typeof value !== "string" ) return CHAT_TRANSLATE_LANGUAGE_DEFAULT;
	const match = CHAT_TRANSLATE_LANGUAGES.find( entry => entry.code === value );
	return match ? match.code : CHAT_TRANSLATE_LANGUAGE_DEFAULT;
}

/*
================
chatTranslateLanguageLabel
================
*/
export function chatTranslateLanguageLabel( code: ChatTranslateLanguage ): string {
	return CHAT_TRANSLATE_LANGUAGES.find( entry => entry.code === code )?.label ?? "English";
}

/*
================
stepChatTranslateLanguage
================
*/
export function stepChatTranslateLanguage( current: ChatTranslateLanguage, delta: number ): ChatTranslateLanguage {
	const index = CHAT_TRANSLATE_LANGUAGES.findIndex( entry => entry.code === current );
	const base = index < 0 ? 0 : index;
	const next = (base + delta % CHAT_TRANSLATE_LANGUAGES.length + CHAT_TRANSLATE_LANGUAGES.length) %
		CHAT_TRANSLATE_LANGUAGES.length;
	return CHAT_TRANSLATE_LANGUAGES[next]!.code;
}

/*
================
normalizeLanguageCode

Takes the primary BCP-47 language subtag in lowercase ("en-US" -> "en").
================
*/
export function normalizeLanguageCode( code: string ): string {
	const primary = code.trim().toLowerCase().split( /[-_]/ )[0] ?? "";
	return primary;
}

/*
================
isTranslatableChatLine

Only incoming player chat on player channels with at least two letters
(after removing item-link markers) is sent to the browser translator.
================
*/
export function isTranslatableChatLine(
	line: Pick<ChatLine, "channel" | "name" | "text" | "outgoing" | "notice" | "eventCall">
): boolean {
	if ( line.outgoing || !line.name || line.notice || line.eventCall ) return false;
	if ( !(PLAYER_CHAT_CHANNELS as readonly number[]).includes( line.channel ) ) return false;
	const plain = line.text.replaceAll( CHAT_LINK_MARKER, " " );
	const letters = plain.match( /\p{L}/gu );
	return (letters?.length ?? 0) >= MIN_TRANSLATABLE_LETTERS;
}

/*
================
maskChatLinkMarkers

Replaces CHAT_LINK_MARKER placeholders with neutral tokens before
translation so item links stay in place when the model rewrites text.
================
*/
export function maskChatLinkMarkers( text: string ): { readonly masked: string; readonly count: number; } {
	let count = 0;
	let masked = "";
	for ( const ch of text ) {
		if ( ch === CHAT_LINK_MARKER ) {
			masked += "[[ITEM" + count + "]]";
			count++;
		} else {
			masked += ch;
		}
	}
	return { masked, count };
}

/*
================
restoreChatLinkMarkers
================
*/
export function restoreChatLinkMarkers( translated: string, expectedCount: number ): string {
	if ( expectedCount <= 0 ) return translated;
	let restoredCount = 0;
	// Link payloads are positional. Fall back to the original on any mismatch.
	if ( translated.includes( CHAT_LINK_MARKER ) ) return "";
	let ordered = true;
	const out = translated.replace( /\[\[ITEM(\d+)\]\]/g, ( _, index: string ) => {
		if ( index !== String( restoredCount ) ) ordered = false;
		restoredCount++;
		return CHAT_LINK_MARKER;
	} );
	return ordered && restoredCount === expectedCount ? out : "";
}

/*
================
chatTranslateBadge

Inline prefix shown before translated lines (and toggled-back originals).
================
*/
export function chatTranslateBadge( entry: ChatLineTranslation ): string {
	const src = normalizeLanguageCode( entry.sourceLanguage ).toUpperCase();
	if ( entry.state === "download" ) return src ? `[Translate ${src}] ` : "[Translate] ";
	if ( entry.state === "downloading" ) return src ? `[Loading ${src}] ` : "[Loading] ";
	if ( entry.showOriginal ) return "[Orig] ";
	const dst = entry.targetLanguage.toUpperCase();
	return src ? `[${src}->${dst}] ` : `[->${dst}] `;
}

/*
================
chatTranslateHelpText

Hover tooltip showing the alternate text (original when viewing the
translation, or translation when viewing the original) alongside any
chat timestamp.
================
*/
export function chatTranslateHelpText(
	original: string,
	entry: ChatLineTranslation,
	timestamp?: string
): string {
	const src = normalizeLanguageCode( entry.sourceLanguage ).toUpperCase();
	const dst = entry.targetLanguage.toUpperCase();
	const cleanOriginal = original.replaceAll( CHAT_LINK_MARKER, "[Item]" );
	const cleanTranslated = entry.translated.replaceAll( CHAT_LINK_MARKER, "[Item]" );
	const lines: string[] = [];
	if ( timestamp ) lines.push( timestamp );
	if ( entry.state === "download" ) {
		const pair = src ? `${src}->${dst}` : dst;
		lines.push( `Click ${chatTranslateBadge( entry ).trim()} once to download the browser's ${pair} pack.` );
		lines.push( "Future messages in this language will translate automatically." );
		if ( entry.error ) lines.push( `Last error: ${entry.error}` );
		return lines.join( "\n" );
	}
	if ( entry.state === "downloading" ) {
		lines.push(
			src ? `Downloading browser ${src}->${dst} language pack...` : "Downloading browser language pack..."
		);
		return lines.join( "\n" );
	}
	if ( entry.showOriginal ) {
		lines.push( `Translated (${dst}): ${cleanTranslated}` );
		lines.push( "Click [Orig] to show translation" );
	} else {
		lines.push( src ? `Original (${src}): ${cleanOriginal}` : `Original: ${cleanOriginal}` );
		lines.push( `Click ${chatTranslateBadge( entry ).trim()} to show original` );
	}
	return lines.join( "\n" );
}
