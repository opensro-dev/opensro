/*
===========================================================================

kali-scene.ts - Black Gull invitation and camera for the resident's performance

===========================================================================
*/
import type { WorldCamera } from "@/engine/contracts/scene";
import { innPoint } from "@/engine/foundation/gameplay/tavern-walk";
import { regionRelativeXZ } from "@/engine/foundation/world/world-space";
import { hall, invited } from "./dart-session";

import { createSilkTouch, parlorFov, silkTarget } from "../foundation/animation/kali-touch";
import { silkCache } from "../foundation/rendering/kali";
export let residentSilks: ImageBitmap[] | undefined;
export const silkTouch = createSilkTouch();
export let performanceStart = 0;
// Optional local detail. Retain the native NPC if playing without the Blender bake.
let detail: ArrayBuffer | undefined, requested = false;
export function residentDetail() {
	if ( !requested && typeof window !== "undefined" ) {
		requested = true;
		void fetch( "/assets/black-gull-kali-v3.bin", { cache: "no-cache" } ).then( async response => {
			if ( !response.ok ) throw Error( "Kali detail HTTP " + response.status );
			const bytes = await response.arrayBuffer();
			const cache = silkCache( bytes );
			if ( !cache ) throw Error( "Invalid Kali silk cache" );
			detail = bytes;
			residentSilks = await Promise.all(
				cache.images.map( png =>
					createImageBitmap( new Blob( [ png ], { type: "image/png" } ), {
						premultiplyAlpha: "none",
						colorSpaceConversion: "none"
					} )
				)
			);
		} ).catch( error => console.warn( "Using original tavern resident", error ) );
	}
	return detail;
}
const location = innPoint( 39, -19, 234.3 );
/*
================
kaliCamera

Hold one eye-level composition through the full take and replay.
================
*/
export function kaliCamera( region: number ): WorldCamera {
	const [x, z] = regionRelativeXZ( region, location );
	const angle = Math.PI / 4, d = 23.8;
	return {
		originRegion: region,
		eye: [ x - d * Math.sin( angle ), location.y + 14, z + d * Math.cos( angle ) ],
		target: [ x, location.y + 12.65, z ],
		near: .35,
		far: 2400,
		fov: parlorFov,
		lockHorizontalFov: true
	};
}
/*
================
meetKali
================
*/
export function meetKali( play = false ) {
	if ( !invited || hall?.Room !== 1 || document.getElementById( "silk" ) ) return;
	const dialog = document.createElement( "dialog" );
	dialog.setAttribute( "aria-label", "Kali · A private invitation" );
	dialog.innerHTML = `
	<style>
	#silk {
		position:fixed;inset:auto 0 4vh;margin:auto;max-width:min(90vw,28rem);max-height:88vh;box-sizing:border-box;
		background:linear-gradient(115deg,#371c13f7,#180f0bf7);color:#ffeac0;border:1px solid #bd8a4c;
		box-shadow:inset 0 0 0 3px #21110c,inset 0 0 0 4px #815327,0 8px 26px #0009;
		font:16px/1.45 Georgia,serif;text-align:center;padding:20px 24px;
	}
	#silk::backdrop{background:linear-gradient(transparent 35%,#11090599)}
	#silk.playing::backdrop{background:transparent}
	#silk.playing button{position:relative;z-index:1}
 #silk.playing{padding:5px 9px;bottom:2vh}
	#silk.playing header{display:none}
	#silk small{display:block;color:#ce9958;letter-spacing:.22em;font-size:11px;margin-bottom:4px}
	#silk b{font-size:21px;color:#ffdb91;font-weight:normal}
	#silk p{margin:8px auto 13px;max-width:32ch}
	#silk button{font:15px Georgia,serif;background:linear-gradient(#753924,#441811);color:#ffe6ad;
		padding:8px 14px;border:1px solid #be904e;margin:4px;cursor:pointer;box-shadow:inset 0 0 0 2px #200d08}
	#silk button:last-of-type{background:#281c13}
	#silk button:hover,#silk button:focus-visible{color:white;border-color:#ffe8a6;background:#824426}
	</style>
	<header><small>◆ BLACK GULL ◆</small><b>Kali · A private invitation</b>
	<p>“Sixty-nine in three. Bram owes me a cup of wine. I told him you could do it.”</p></header>
	<button>Stay for the performance · 18+</button><button>Leave</button>`;
	dialog.id = "silk";
	const [stay, leave] = dialog.querySelectorAll( "button" );
	let frame = 0;
	// The modal owns the pointer so these taps never issue a world move.
	const surface = document.createElement( "div" );
	surface.style.cssText = "position:fixed;inset:0;touch-action:none;z-index:-1";
	surface.hidden = true;
	dialog.append( surface );
	function target( event: PointerEvent ) {
		const box = surface.getBoundingClientRect();
		return silkTarget( event.clientX - box.left, event.clientY - box.top, box.width, box.height );
	}
	surface.onpointermove = event => {
		surface.style.cursor = target( event ) >= 0 ? "pointer" : "default";
	};
	surface.onpointerdown = event => {
		if ( event.button !== 0 || surface.hidden ) return;
		event.stopPropagation();
		event.preventDefault();
		silkTouch.tap( target( event ), performance.now() / 1000 );
	};
	function check() {
		if ( !invited || hall?.Room !== 1 ) {
			dialog.close();
			return;
		}
		surface.hidden = !performanceStart || performance.now() - performanceStart < 6400;
		frame = requestAnimationFrame( check );
	}
	stay!.onclick = () => {
		silkTouch.reset();
		surface.hidden = true;
		performanceStart = performance.now();
		dialog.classList.add( "playing" );
		stay!.textContent = "Replay scene";
	};
	leave!.onclick = () => dialog.close();
	dialog.onclose = () => {
		performanceStart = 0;
		silkTouch.reset();
		cancelAnimationFrame( frame );
		dialog.remove();
	};
	document.body.append( dialog );
	dialog.showModal();
	if ( play ) stay!.click();
	check();
}
