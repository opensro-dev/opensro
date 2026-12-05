/*
===========================================================================

title-contract.ts - shapes shared by the title screens

The native layout nodes the title resources load, and the interaction state
ui.ts hands the title renderer each frame.

===========================================================================
*/
import type { ResLayoutImages } from "@/engine/foundation/ui/res-layout";
import type { FontAtlas } from "@/engine/foundation/rendering/ui-glyphs";
import type { CharacterRecord, ServerRecord } from "@/engine/contracts/session";
export interface TitleNode {
	id: number;
	name: string;
	rect: { x: number; y: number; width: number; height: number; };
	clientRect?: { x: number; y: number; width: number; height: number; };
	ddj?: { publicPath: string; };
	text?: string;
	fontIndex?: number;
	fontColor?: { r: number; g: number; b: number; a: number; };
	hAlign?: number;
	vAlign?: number;
}
export interface TitleLayout {
	controlsByName: Record<string, TitleNode>;
	sections: { name: string; nodes: TitleNode[]; }[];
}
// Port-only, not native (v1.696 interface, #5118): the later title set, published only complete.
export interface TitleLater {
	nodes: Record<string, TitleNode>;
	dockNodes: Record<string, TitleNode>;
	dockSections: TitleLayout["sections"];
	text: Record<string, string>;
	// The CNIFLobbyCharInfo layout (niflobbycharinfo.2dt).
	charInfo: {
		root: string;
		controls: {
			key: string;
			rect: readonly [number, number, number, number];
			texture: string;
			textKey: string;
			flags: number;
		}[];
	};
	images: ResLayoutImages;
	// textzonename: a region id's town or field name.
	zones: Record<string, string>;
}
export interface TitleInteraction {
	hover: string | null;
	pressed: string | null;
	focus: string | null;
	draft: string;
	offset: number;
	now: number;
	message: string;
	selection?: readonly number[];
	// A login request is in flight: the account and password edits are locked.
	// Other pending work (a server-list refresh) leaves them editable.
	credentialsLocked?: boolean;
	// Port-only, not native (#3925): the maintenance notice line for the
	// login and server-list screens, while the Experimental row is on and
	// a maintenance runs. Absent is the native title.
	notice?: string;
}

/*
================
TitleData

The loaded title resources (resources.ts data()): the retail layouts, the
font and the text catalogue, and the later set once it is complete.
================
*/
export interface TitleData {
	creation: (TitleLayout | undefined)[];
	nodes: Record<string, TitleNode>;
	dockNodes: Record<string, TitleNode>;
	dockSections: TitleLayout["sections"];
	font: FontAtlas;
	text: Record<string, string>;
	later?: TitleLater;
}

/*
================
TitleView

What ui.ts hands the title renderer each frame besides the frontend
snapshot: the window size, the login form, the server list and the dock's
roster.
================
*/
export interface TitleView {
	readonly w: number;
	readonly h: number;
	readonly account: string;
	readonly password: string;
	readonly servers: readonly ServerRecord[];
	readonly selected: string;
	readonly pending: boolean;
	readonly serverList: boolean;
	readonly input: TitleInteraction;
	readonly roster?: readonly CharacterRecord[];
	readonly selectedCharacter?: string;
}
