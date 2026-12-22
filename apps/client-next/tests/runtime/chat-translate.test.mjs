import "../helpers/native-source-loader.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const { CHAT_LINK_MARKER } = await import( "../../src/engine/foundation/gameplay/chat-item-links.ts" );
const {
	chatTranslateBadge,
	chatTranslateHelpText,
	chatTranslateLanguageLabel,
	isTranslatableChatLine,
	maskChatLinkMarkers,
	parseChatTranslateLanguage,
	restoreChatLinkMarkers,
	stepChatTranslateLanguage
} = await import( "../../src/engine/foundation/ui/chat-translate.ts" );
const { experimentalOptions } = await import( "../../src/engine/foundation/ui/experimental-options.ts" );
const { createChatTranslateHud } = await import( "../../src/engine/runtime/ui/hud/chat-translate-hud.ts" );

function flushMicrotasks() {
	return new Promise( resolve => setTimeout( resolve, 10 ) );
}

test("language helpers validate, label, and wrap cleanly", () => {
	assert.equal( parseChatTranslateLanguage( "tr" ), "tr" );
	assert.equal( parseChatTranslateLanguage( "unknown" ), "en" );
	assert.equal( parseChatTranslateLanguage( null ), "en" );
	assert.equal( chatTranslateLanguageLabel( "de" ), "German" );
	assert.equal( stepChatTranslateLanguage( "en", 1 ), "tr" );
	assert.equal( stepChatTranslateLanguage( "en", -1 ), "nl" );
});

test("isTranslatableChatLine filters to incoming player chat with letters", () => {
	assert.equal( isTranslatableChatLine( { channel: 1, name: "Ali", text: "Merhaba", outgoing: false } ), true );
	assert.equal( isTranslatableChatLine( { channel: 2, name: "Ali", text: "Selam", outgoing: false } ), true );
	assert.equal( isTranslatableChatLine( { channel: 1, name: "Me", text: "Hello", outgoing: true } ), false );
	assert.equal( isTranslatableChatLine( { channel: 7, name: "", text: "Unique spawned", outgoing: false } ), false );
	assert.equal( isTranslatableChatLine( { channel: 1, name: "Ali", text: "12345!!!", outgoing: false } ), false );
});

test("chat link markers survive translation round-trip", () => {
	const original = `Selling ${CHAT_LINK_MARKER} for 5m`;
	const { masked, count } = maskChatLinkMarkers( original );
	assert.equal( count, 1 );
	assert.equal( masked, "Selling [[ITEM0]] for 5m" );
	const restored = restoreChatLinkMarkers( "Vendo [[ITEM0]] por 5m", count );
	assert.equal( restored, `Vendo ${CHAT_LINK_MARKER} por 5m` );
	assert.equal( restoreChatLinkMarkers( "Vendo", count ), "" );
	assert.equal( restoreChatLinkMarkers( "[[ITEM0]] [[ITEM0]]", count ), "" );
	assert.equal( restoreChatLinkMarkers( "[[ITEM1]] [[ITEM0]]", 2 ), "" );
});

test("experimentalOptions persists chatAutoTranslate and chatTranslateLanguage", () => {
	const defaults = experimentalOptions();
	assert.equal( defaults.chatAutoTranslate, false );
	assert.equal( defaults.chatTranslateLanguage, "en" );
	const saved = experimentalOptions( { chatAutoTranslate: true, chatTranslateLanguage: "es" } );
	assert.equal( saved.chatAutoTranslate, true );
	assert.equal( saved.chatTranslateLanguage, "es" );
});

test("chatTranslateHud translates foreign chat, skips same language, and toggles original", async () => {
	let updates = 0;
	let translateCalls = 0;
	const hud = createChatTranslateHud( {
		onUpdate: () => {
			updates++;
		},
		api: {
			detector: {
				async availability() {
					return "available";
				},
				async create() {
					return {
						async detect( text ) {
							if ( text.includes( "Hola" ) ) return [ { detectedLanguage: "es", confidence: 0.95 } ];
							return [ { detectedLanguage: "en", confidence: 0.95 } ];
						}
					};
				}
			},
			translator: {
				async availability( { sourceLanguage, targetLanguage } ) {
					return sourceLanguage === "es" && targetLanguage === "en" ? "available" : "unavailable";
				},
				async create() {
					return {
						async translate( text ) {
							translateCalls++;
							return text.replace( "Hola amigos", "Hello friends" );
						}
					};
				}
			}
		}
	} );
	assert.equal( hud.supported(), true );
	const lines = [
		{ sequence: 1, channel: 1, name: "Carlos", text: "Hola amigos", outgoing: false },
		{ sequence: 2, channel: 1, name: "Bob", text: "Hello there", outgoing: false }
	];
	hud.sync( lines, true, "en" );
	await flushMicrotasks();

	const map = hud.sync( lines, true, "en" );
	assert.ok( map );
	assert.equal( translateCalls, 1 );
	assert.ok( updates >= 1 );
	assert.equal( map.has( 2 ), false );
	const entry = map.get( 1 );
	assert.ok( entry );
	assert.equal( entry.translated, "Hello friends" );
	assert.equal( entry.sourceLanguage, "es" );
	assert.equal( entry.showOriginal, false );
	assert.equal( chatTranslateBadge( entry ), "[ES->EN] " );
	assert.match( chatTranslateHelpText( "Hola amigos", entry ), /Original \(ES\): Hola amigos/ );

	assert.equal( hud.toggleOriginal( 1 ), true );
	const toggled = hud.sync( lines, true, "en" )?.get( 1 );
	assert.equal( toggled?.showOriginal, true );
	assert.equal( chatTranslateBadge( toggled ), "[Orig] " );
	hud.sync( lines, false, "en" );
	assert.equal( map.size, 0 );
	hud.sync( lines, true, "en" );
	hud.sync( [], true, "en" );
	await flushMicrotasks();
	assert.equal( map.size, 0 );
	assert.equal( translateCalls, 1 );
	assert.match( chatTranslateHelpText( "Hola amigos", toggled ), /Translated \(EN\): Hello friends/ );
});

test("chatTranslateHud reports unsupported when browser APIs are absent", () => {
	const hud = createChatTranslateHud( {
		onUpdate: () => {},
		api: {}
	} );
	assert.equal( hud.supported(), false );
	assert.match( hud.statusText(), /Chrome\/Edge 138\+/ );
	assert.equal(
		hud.sync( [ { sequence: 1, channel: 1, name: "A", text: "Hola", outgoing: false } ], true, "en" ),
		undefined
	);
});

test("chatTranslateHud shows clickable download badge when pack is downloadable and translates after click", async () => {
	let downloaded = false;
	const hud = createChatTranslateHud( {
		onUpdate: () => {},
		api: {
			detector: {
				async availability() {
					return "available";
				},
				async create() {
					return {
						async detect() {
							return [ { detectedLanguage: "es", confidence: 0.95 } ];
						}
					};
				}
			},
			translator: {
				async availability() {
					return downloaded ? "available" : "downloadable";
				},
				async create() {
					downloaded = true;
					return {
						async translate() {
							return "Hello friends";
						}
					};
				}
			}
		}
	} );
	const lines = [ { sequence: 10, channel: 1, name: "Kresko", text: "Hola amigos", outgoing: false } ];
	hud.sync( lines, true, "en" );
	await flushMicrotasks();

	const waiting = hud.sync( lines, true, "en" )?.get( 10 );
	assert.ok( waiting );
	assert.equal( waiting.state, "download" );
	assert.equal( chatTranslateBadge( waiting ), "[Translate ES] " );

	assert.equal( hud.toggleOriginal( 10 ), true );
	await flushMicrotasks();

	const ready = hud.sync( lines, true, "en" )?.get( 10 );
	assert.ok( ready );
	assert.equal( ready.state, "ready" );
	assert.equal( ready.translated, "Hello friends" );
	assert.equal( chatTranslateBadge( ready ), "[ES->EN] " );
});
