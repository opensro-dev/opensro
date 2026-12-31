/*
===========================================================================

login.ts - the login window

The small logo over the login box, its captions, the account and
password edits, the server button with the chosen server's name (kept to
its field, fitted-text.ts), and OK and Cancel. The window takes input unless the server list is open or the
login was accepted, and fits inside the playfield.

===========================================================================
*/
import { fitUiGroup } from "@/engine/foundation/ui/layout";
import { drawLoginArt, loginBox } from "../later-title";
import { button } from "./button";
import { fittedText } from "./fitted-text";
import { authoredText, image, picture, type TitleFrame } from "./frame";
import { ACCOUNT_FIELD, drawCredentialField, type LoginPlace, loginLocal, PASSWORD_FIELD } from "./login-fields";

// The small logo's art size. 0x743B80 anchors it 114 above the centre;
// where that does not fit, a tall window keeps it a panel gap above the
// login box, which starts 6 below the centre.
const LOGO_WIDTH = 508;
const LOGO_HEIGHT = 172;
const LOGO_ABOVE_CENTRE = 114;
const LOGIN_BELOW_CENTRE = 6;
const LOGO_GAP = 8;
// The login box's captions.
const LOGIN_STATICS = [ "GDR_STATIC1", "GDR_STATIC2", "GDR_STATIC3" ];
// OK and Cancel: their left edges from the centre, on the retail row below
// the centre or a gap below the later box.
const LOGIN_BUTTONS = [ { name: "GDR_BTN_OK", id: "login", left: -100 }, {
	name: "GDR_BTN_CANCEL",
	id: "logout",
	left: 9
} ] as const;
const RETAIL_BUTTON_ROW = 156;
const LATER_BUTTON_GAP = 10;

/*
================
drawLogin
================
*/
export function drawLogin( frame: TitleFrame, alpha: number ) {
	const { cx, cy, scale } = frame, nodes = frame.nodes!, input = frame.view.input;
	const firstQuad = frame.quads.length, firstControl = frame.controls.length;
	picture( frame, "GDR_STA_LOGO", [
		cx - LOGO_WIDTH / 2 * scale,
		Math.min( cy - LOGO_ABOVE_CENTRE, cy + LOGIN_BELOW_CENTRE - LOGO_HEIGHT * scale - LOGO_GAP ),
		LOGO_WIDTH * scale,
		LOGO_HEIGHT * scale
	], alpha );
	// Port-only, not native (v1.696 interface, #5118): the later box uses its authored size.
	const box = loginBox( frame.later, nodes.GDR_STA_LOGINWINDOW!, cx, cy );
	const place: LoginPlace = {
		box,
		alpha,
		interactive: !frame.view.serverList && frame.state.phase !== "login-accepted"
	};
	drawLoginArt(
		frame.later,
		nodes.GDR_STA_LOGINWINDOW!,
		box,
		alpha,
		( path, rect, a, uv ) => image( frame, path, rect, a, uv )
	);
	drawStatics( frame, place );
	drawCredentialField( frame, place, ACCOUNT_FIELD );
	drawCredentialField( frame, place, PASSWORD_FIELD );
	// Only a login attempt locks the server choice. A list refresh must
	// not: the overlay drops clicks on a disabled control, and the reveal
	// starts a refresh exactly when players reach LIST.
	button( frame, {
		name: "GDR_BTN_SERVER",
		id: "native:servers",
		rect: loginLocal( frame, box, "GDR_BTN_SERVER" ),
		alpha,
		interactive: place.interactive,
		inhibited: input.credentialsLocked === true
	} );
	const server = frame.view.servers.find( s => s.id === frame.view.selected );
	// Port-only: a name too wide for the field narrows or glides (fitted-text.ts).
	fittedText( frame, nodes.GDR_STA_SERVER!, server?.name ?? "", loginLocal( frame, box, "GDR_STA_SERVER" ), alpha );
	for ( const spec of LOGIN_BUTTONS ) drawLoginButton( frame, place, spec );
	fitUiGroup( frame.quads, frame.controls, firstQuad, firstControl, frame.playfield, frame.full );
}

/*
================
drawStatics
================
*/
function drawStatics( frame: TitleFrame, place: LoginPlace ) {
	for ( const name of LOGIN_STATICS ) {
		const node = frame.nodes![name]!;
		authoredText(
			frame,
			node,
			frame.data!.text[node.text!] ?? "",
			loginLocal( frame, place.box, name ),
			place.alpha
		);
	}
}

/*
================
drawLoginButton
================
*/
function drawLoginButton( frame: TitleFrame, place: LoginPlace, spec: typeof LOGIN_BUTTONS[number] ) {
	const node = frame.nodes![spec.name]!, box = place.box;
	const y = frame.later ? box[1] + box[3] + LATER_BUTTON_GAP : frame.cy + RETAIL_BUTTON_ROW;
	button( frame, {
		name: spec.name,
		id: spec.id,
		rect: [ frame.cx + spec.left, y, node.rect.width, node.rect.height ],
		alpha: place.alpha,
		interactive: place.interactive,
		inhibited: frame.pending
	} );
}
