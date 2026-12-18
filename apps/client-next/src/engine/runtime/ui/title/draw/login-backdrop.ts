/*
===========================================================================

login-backdrop.ts - static scenery for the port-only Skip 3D intro option

Use the shipped Hotan painting without its baked-in corner logo. The
login screen owns the logo, controls and framing bars at every aspect ratio.

===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { fill, image, type TitleFrame } from "./frame";

const PAINTING = nativeImage( "Media/interface/loading/loading_hotan.ddj" );
const ART_WIDTH = 1024;
const ART_HEIGHT = 768;
const LANDSCAPE_TOP = 200;
const LANDSCAPE_WIDTH = 802;
const LANDSCAPE_HEIGHT = 284;
const DOME_X = 333;
const VERTICAL_ANCHOR = 1 / 3;
const SHADE = .39;

/*
================
drawLoginBackdrop

Cover the space between the bars without stretching. On narrow screens
crop towards the dome. Favor the skyline on wide screens.
================
*/
export function drawLoginBackdrop( frame: TitleFrame ) {
	const { w, top, bottom } = frame;
	const height = bottom - top;
	if ( w <= 0 || height <= 0 ) return;
	const scale = Math.max( w / LANDSCAPE_WIDTH, height / LANDSCAPE_HEIGHT );
	const width = w / scale, rows = height / scale;
	const x = Math.max( 0, DOME_X - width / 2 );
	const y = LANDSCAPE_TOP + (LANDSCAPE_HEIGHT - rows) * VERTICAL_ANCHOR;
	const rect = [ 0, top, w, height ] as const;
	image( frame, PAINTING, rect, 1, [ x / ART_WIDTH, y / ART_HEIGHT, width / ART_WIDTH, rows / ART_HEIGHT ] );
	fill( frame, rect, SHADE );
}
