/*
===========================================================================

awaken-page.ts - the Alchemy window's Upgrade page (#4574)

Port-only, later-native (v1.696), behind the server's SRO_AWAKEN_STONES. The
page holds a piece of equipment and an Awaken Stone, the later client's own
words on what an upgrade takes away, a progress bar and one button. The rules
of what may be staged are foundation/ui/awaken-staging.ts.

The parts and the art are the v1.696 client's page (res_ui/
nifenchantwnd_re.2dt), set closer together as the Socket page's are: the
port's window has the older one's height. As in that client the press sends
at once, and the running upgrade can be stopped.

===========================================================================
*/
import type { InventoryItem } from "@/engine/contracts/gameplay";
import type { AwakenState } from "@/engine/contracts/item-process";
import type { UiQuad, UiRect } from "@/engine/contracts/ui";
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import {
	type AwakenStaging,
	EMPTY_AWAKEN_STAGING,
	heldAwakenStaging,
	stageAwakenItem,
	stagedAwakenRequest
} from "@/engine/foundation/ui/awaken-staging";
import { markupBody } from "@/engine/foundation/ui/text-message-box";
import { textLines } from "@/engine/foundation/ui/text-lines";
import type { UiAuthoredFrame } from "../frame/frame-contract";
import { drawButton, drawGauge, drawImage, drawPanel, placed } from "./alchemy-parts";
import type { AlchemyPageInput, AlchemyPagePress } from "./alchemy-pages";

const ITEM_FRAME = nativeImage( "Media/interface/messagebox/msgbox_itemwindow.ddj" );

// Every rect is from the page's top left corner.
const PAGE_RECT: UiRect = [ 17, 2, 342, 210 ];
const GEAR_RECT: UiRect = [ 24, 12, 48, 48 ];
const STONE_RECT: UiRect = [ 24, 76, 48, 48 ];
const HELP_RECT: UiRect = [ 84, 10, 268, 132 ];
const BUTTON_RECT: UiRect = [ 129, 180, 112, 24 ];
const LINE_HEIGHT = 14;
const ICON_INSET = 8;
const ICON_SIZE = 32;

const ITEM_ID = "alchemy-slot:";
const NO_ITEM_ID = "alchemy-empty:upgrade-";
const START_ID = "alchemy-upgrade-start";
const STOP_ID = "alchemy-cancel";
const HELP_TEXT = "UIIT_STT_UPGRADE_UPGRADE_DESC";
const START_TEXT = "UIIT_STT_UPGRADE_UPGRADE";
const STOP_TEXT = "UIIT_CTL_CANCEL";

/*
================
drawPlace

The equipment's or the stone's place.
================
*/
function drawPlace(
	frame: UiAuthoredFrame,
	input: AlchemyPageInput,
	spec: { readonly rect: UiRect; readonly name: string; readonly item: InventoryItem | null; readonly held: boolean; }
) {
	const { item } = spec, slot = placed( spec.rect, input.px, input.py );
	drawImage( frame, slot, ITEM_FRAME );
	input.paint.nativeItem( frame, input.itemSlots, {
		id: item ? ITEM_ID + item.slot : NO_ITEM_ID + spec.name,
		item: item ?? undefined,
		r: [ slot[0] + ICON_INSET, slot[1] + ICON_INSET, ICON_SIZE, ICON_SIZE ],
		disabled: spec.held
	} );
}

/*
================
drawHelp

The later client's text in its own colours, each authored line broken at the
page's width.
================
*/
function drawHelp( frame: UiAuthoredFrame, input: AlchemyPageInput ) {
	const area = placed( HELP_RECT, input.px, input.py );
	const measure = ( value: string ) => frame.text.run( value ).width;
	const lines = markupBody( input.copy( HELP_TEXT ) ).flatMap( ( { value, color } ) =>
		textLines( value.trim(), area[2], measure ).map( words => ({ words, color: color ?? frame.white }) )
	).filter( line => line.words );
	lines.forEach( ( { words, color }: { words: string; color: UiQuad["color"]; }, i ) => {
		const at: UiRect = [ area[0], area[1] + i * LINE_HEIGHT, area[2], LINE_HEIGHT ];
		frame.quads.push( ...frame.text.quads( words, at, frame.full, color ) );
	} );
}

/*
================
createAwakenPage
================
*/
export function createAwakenPage() {
	let staging: AwakenStaging = EMPTY_AWAKEN_STAGING;
	return {
		/*
		================
		reset
		================
		*/
		reset() {
			staging = EMPTY_AWAKEN_STAGING;
		},
		/*
		================
		give

		A bag item dropped or clicked onto the window.
		================
		*/
		give( item: InventoryItem, inventory: readonly InventoryItem[], state: AwakenState ): AlchemyPagePress {
			if ( state.pending ) return {};
			const step = stageAwakenItem( heldAwakenStaging( staging, inventory ), item );
			staging = step.staging;
			return step.refusal ? { refusal: step.refusal } : {};
		},
		/*
		================
		press
		================
		*/
		press( id: string, inventory: readonly InventoryItem[], state: AwakenState ): AlchemyPagePress {
			staging = heldAwakenStaging( staging, inventory );
			const request = stagedAwakenRequest( staging );
			if ( id !== START_ID || state.pending || !request ) return {};
			return { command: { kind: "alchemy-awaken", ...request } };
		},
		/*
		================
		draw
		================
		*/
		draw( frame: UiAuthoredFrame, input: AlchemyPageInput, { pending }: AwakenState ) {
			staging = heldAwakenStaging( staging, input.inventory );
			const { target, stone } = staging, held = pending !== null;
			drawPanel( frame, placed( PAGE_RECT, input.px, input.py ) );
			drawPlace( frame, input, { rect: GEAR_RECT, name: "gear", item: target, held } );
			drawPlace( frame, input, { rect: STONE_RECT, name: "stone", item: stone, held } );
			drawHelp( frame, input );
			drawGauge( frame, { ...input, startedAtMs: pending?.startedAtMs } );
			drawButton( frame, {
				id: held ? STOP_ID : START_ID,
				label: input.copy( held ? STOP_TEXT : START_TEXT ),
				rect: placed( BUTTON_RECT, input.px, input.py ),
				disabled: !held && !stone
			} );
		}
	};
}
