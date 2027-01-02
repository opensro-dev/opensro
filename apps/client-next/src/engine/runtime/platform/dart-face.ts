/*
===========================================================================
dart-face.ts - Black Gull brass rim, scoring wire and sisal texture.
===========================================================================
*/
import { sectors } from "@/engine/foundation/gameplay/darts";
const RIM = 217, STUD_RADIUS = 196, FIBERS = 37000;
/*
================
boardFace
================
*/
export function boardFace() {
	const canvas = document.createElement( "canvas" );
	canvas.width = canvas.height = 1000;
	const c = canvas.getContext( "2d" )!;
	c.translate( 500, 500 );
	c.scale( 2.28, 2.28 );
	/*
	================
	circle
	================
	*/
	function circle( r: number, color: string | CanvasGradient ) {
		c.beginPath();
		c.arc( 0, 0, r, 0, Math.PI * 2 );
		c.fillStyle = color;
		c.fill();
		c.strokeStyle = "#b0945c";
		c.lineWidth = .6;
		c.stroke();
	}
	const brass = c.createLinearGradient( -RIM, -RIM, RIM, RIM );
	brass.addColorStop( 0, "#784528" );
	brass.addColorStop( .26, "#ffdf99" );
	brass.addColorStop( .52, "#995227" );
	brass.addColorStop( .78, "#e3ac5a" );
	brass.addColorStop( 1, "#61331c" );
	circle( RIM, "#2f1e18" );
	circle( 214, brass );
	circle( 211, "#532c19" );
	circle( 210, brass );
	circle( 207, "#111918" );
	circle( 202, "#1e2926" );
	const a = Math.PI / 10;
	for ( const [i, n] of sectors.entries() ) {
		c.save();
		c.rotate( i * a );
		c.save();
		c.rotate( a / 2 );
		c.translate( 0, -STUD_RADIUS );
		c.scale( 1, 2 );
		c.rotate( Math.PI / 4 );
		c.fillStyle = "#a56f3c";
		c.fillRect( -2, -2, 4, 4 );
		c.fillStyle = "#ffdf94";
		c.fillRect( -2, -2, 2, 2 );
		c.restore();
		for (
			const [outer, inner, ring] of [ [ 170, 162, 1 ], [ 162, 107, 0 ], [ 107, 99, 1 ], [ 99, 15.9, 0 ] ] as const
		) {
			c.beginPath();
			c.arc( 0, 0, outer, -Math.PI / 2 - a / 2, -Math.PI / 2 + a / 2 );
			c.arc( 0, 0, inner, -Math.PI / 2 + a / 2, -Math.PI / 2 - a / 2, true );
			c.closePath();
			c.fillStyle = ring ? (i % 2 ? "#197966" : "#bb3930") : (i % 2 ? "#ebd4a3" : "#20201d");
			c.fill();
			c.strokeStyle = brass;
			c.lineWidth = .52;
			c.stroke();
		}
		c.translate( 0, -186 );
		c.rotate( -i * a );
		c.textAlign = "center";
		c.textBaseline = "middle";
		c.font = "bold 21px Georgia";
		c.fillStyle = "#090704";
		c.fillText( String( n ), .7, 2.4 );
		c.fillStyle = "#ffeac1";
		c.fillText( String( n ), 0, 1 );
		c.restore();
	}
	circle( 15.9, "#137764" );
	circle( 6.35, "#c44130" );
	const light = c.createRadialGradient( -52, -90, 10, 0, 0, RIM );
	light.addColorStop( 0, "#ffd48326" );
	light.addColorStop( .7, "#50281604" );
	light.addColorStop( 1, "#11060062" );
	c.fillStyle = light;
	c.beginPath();
	c.arc( 0, 0, RIM, 0, 2 * Math.PI );
	c.fill();
	c.globalAlpha = .13;
	for ( let j = 0; j < FIBERS; j++ ) {
		const t = Math.random() * Math.PI * 2, r = Math.sqrt( Math.random() ) * 170;
		c.fillStyle = j % 2 ? "#000" : "#fff";
		c.fillRect( Math.sin( t ) * r, Math.cos( t ) * r, .63, 1.3 );
	}
	return canvas;
}
