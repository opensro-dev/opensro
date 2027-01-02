/*
===========================================================================
black-gull-darts.ts - Black Gull house scoreboard, aim and challenge controls.
Port-only, custom. Draw confirmed scores at impact, never predict the winner.
===========================================================================
*/
import { nativeImage } from "@/engine/foundation/assets/native-image-path";
import { decodeNativeTexture, decodeNativeTextureLevel } from "@/engine/foundation/assets/native-texture";
import { nativeFrameParts } from "@/engine/foundation/ui/frame-ring";
import type { Hall, Round } from "@/engine/foundation/gameplay/darts";
import { hall, visible } from "../dart-session";
import { match, focusBoard, sightBox } from "../dart-scene";
import { aimOffset, op, shotData, sectors } from "@/engine/foundation/gameplay/darts";

// The scoreboard lives above the 3D aiming surface. Share the game window's
// original eight frame pieces, font and button states with the rendered HUD.
const faces = {
	tile: "bg_tile/com_bg_tile_b",
	button: "com_button",
	hover: "com_button_focus",
	press: "com_button_press",
	tab: "com_long_tab_off",
	selected: "com_long_tab_on",
	close: "com_windowclose",
	closeHover: "com_windowclose_focus",
	closePress: "com_windowclose_press"
};
let skin: Promise<Record<string, string>> | undefined;
async function sprite( path: string ) {
	const response = await fetch( path, { cache: "force-cache" } );
	if ( !response.ok ) throw Error( "Missing UI image " + path );
	const texture = decodeNativeTexture( new Uint8Array( await response.arrayBuffer() ) );
	const canvas = document.createElement( "canvas" );
	canvas.width = texture.width;
	canvas.height = texture.height;
	const ctx = canvas.getContext( "2d" )!, image = ctx.createImageData( canvas.width, canvas.height );
	image.data.set( decodeNativeTextureLevel( texture, 0 ) );
	ctx.putImageData( image, 0, 0 );
	return canvas;
}
async function windowArt() {
	const images: Record<string, string> = {};
	await Promise.all(
		Object.entries( faces ).map( async ( [name, file] ) => {
			const image = await sprite( nativeImage( "Media/interface/ifcommon/" + file + ".ddj" ) );
			images[name] = image.toDataURL();
		} )
	);
	const pieces = await Promise.all( nativeFrameParts( "Media/interface/frame/mframe_wnd_" ).map( sprite ) );
	const canvas = document.createElement( "canvas" );
	canvas.width = 208;
	canvas.height = 244;
	const context = canvas.getContext( "2d" )!;
	// Preserve the 40x68 title corners and the 40x48 bottom corners.
	const slots = [ [ 0, 0 ], [ 168, 0 ], [ 168, 196 ], [ 0, 196 ], [ 0, 68 ], [ 40, 0 ], [ 168, 68 ], [ 40, 196 ] ];
	pieces.forEach( ( piece, i ) => context.drawImage( piece, slots[i]![0]!, slots[i]![1]! ) );
	images.ring = canvas.toDataURL();
	return images;
}

export function boardChoices( state: Hall, gid: number ) {
	const game = state.Game;
	const free = !game || !!game.Result;
	const host = state.Host, invite = state.Invite;
	const soloist = game?.Players.length === 1 ? game.Players[0]?.GID : undefined;
	const spectator = !state.People.some( p => p.GID === gid && !p.Seated );
	const available = !spectator && !host && !invite;
	return {
		spectator,
		solo: free && available,
		host: free && available,
		join: !spectator && free && host && host.GID !== gid && !invite ? host : undefined,
		cancel: host?.GID === gid,
		rivals: available ?
			state.People.filter( p => !p.Seated && p.GID !== gid && (free || soloist === gid || soloist === p.GID) ) :
			[],
		invited: !spectator && invite?.To === gid ? state.People.find( p => p.GID === invite.From ) : undefined
	};
}

const VISIT_SIZE = 3, SOLO_LENGTH = 20;
const DOUBLE_BULL = 50;

// At impact the server retains the previous leg's darts for the animation.
// A checkout can hand the same thrower the opening visit of the next leg.
export function boardProgress( g: Round, gid: number ) {
	const solo = g.Players.length === 1;
	const legs = g.Legs ?? [ 0, 0 ];
	const won = legs[0] + legs[1];
	const checkout = !solo && !g.Result && g.LegWon;
	const current = g.Players[g.Turn]!;
	const hits = g.Hits ?? [];
	const fresh = checkout || hits.length === VISIT_SIZE || g.Thrower !== current.GID || g.Visit < 0;
	const remaining = VISIT_SIZE - (fresh ? 0 : hits.length);
	const winner = g.Players.find( p => p.GID === g.Thrower );
	const transition = checkout && winner ?
		(winner.GID === gid ? "You" : winner.Name) + " won leg " + won :
		"";
	const leg = Math.max( ...legs ) >= 2 ? won : won + 1;
	const heading = solo ?
		"Solo · " + g.Count + " / " + SOLO_LENGTH :
		"501 · " + (leg === 3 ? "Deciding leg" : "Leg " + leg + " of 3");
	const turn = !solo && (checkout || !g.Count) ?
		(current.GID === gid ? "You open" : current.Name + " opens") + " leg " + leg :
		current.GID === gid ?
		"Your throw" :
		current.Name + " to throw";
	return {
		heading,
		legs,
		transition,
		remaining,
		status: g.Result || (solo ? turn : turn + " · " + remaining + " left")
	};
}

const GREEN_START = .55, GREEN_END = .65;
const NEXT_THROW_MS = 1240, HANDOVER_MS = 2260, ACK_WAIT_MS = 1600;

/*
================
buildFinishes

Start at a double and work backwards. Prefer short routes with big singles
over risky triples when either can leave a double on the same dart.
================
*/
function buildFinishes() {
	const finishes = new Map<number, string[]>();
	const options = new Map<number, string>();
	for ( const n of [ ...sectors ].sort( ( a, b ) => b - a ) ) {
		finishes.set( 2 * n, [ "D" + n ] );
		options.set( n, String( n ) );
	}
	finishes.set( DOUBLE_BULL, [ "Bull" ] );
	options.set( DOUBLE_BULL / 2, "25" );
	for ( const [n, [label]] of finishes ) if ( !options.has( n ) ) options.set( n, label! );
	for ( const n of sectors ) if ( !options.has( 3 * n ) ) options.set( 3 * n, "T" + n );
	for ( let size = 1; size < VISIT_SIZE; size++ ) {
		const tails = [ ...finishes ].filter( ( [, route] ) => route.length === size );
		for ( const [points, label] of options ) {
			for ( const [left, route] of tails ) {
				if ( !finishes.has( points + left ) ) finishes.set( points + left, [ label, ...route ] );
			}
		}
	}
	return finishes;
}
const finishes = buildFinishes();

/*
================
checkoutRoute
================
*/
export function checkoutRoute( left: number, darts: number ) {
	const route = finishes.get( left );
	return route && route.length <= darts ? route.join( " → " ) : "";
}

/*
================
openDarts
================
*/
export function openDarts( gid: number, room: number, send: ( op: number, data: number ) => void ) {
	if ( document.getElementById( "gull-match" ) ) return;
	const dialog = document.createElement( "dialog" );
	dialog.id = "gull-match";
	dialog.setAttribute( "aria-label", "Black Gull darts" );
	dialog.innerHTML = `
 <style>
 @font-face{font-family:GullUI;src:url("/assets/fonts/sro-default.ttf");font-display:swap}
 #gull-match{position:fixed;inset:0;margin:0;padding:0;width:100vw;height:100vh;max-width:none;max-height:none;overflow:hidden;background:transparent;color:#fff;border:none;font:13px/1.45 GullUI,Tahoma,sans-serif;color-scheme:dark;pointer-events:auto}
 #gull-match::backdrop{background:transparent}
 #gull-match *{box-sizing:border-box}
 #gull-match [hidden]{display:none}
 #gull-match .aim{position:absolute;inset:0;cursor:auto;touch-action:none}
 #gull-match .aim.ready{cursor:none}
 #gull-match .sight{position:absolute;pointer-events:none;left:-10px;top:-10px;border:1px solid white;box-shadow:0 0 0 1px #321b12,0 0 10px #0009,inset 0 0 3px black;width:20px;height:20px;border-radius:100%}
 #gull-match .sight:after{content:"";position:absolute;left:7px;top:7px;width:4px;height:4px;background:white;box-shadow:0 0 2px 1px black;border-radius:100%}
 #gull-match .sight.ready{border:2px solid #68ffbc;box-shadow:0 0 0 1px #112c21,0 0 8px #2aedac}
 #gull-match .sight.ready:after{left:6px;top:6px}
 #gull-match aside{position:absolute;right:16px;top:24px;width:min(254px,26vw);min-width:210px;max-height:92vh;display:flex;flex-direction:column;text-shadow:1px 1px #000;isolation:isolate}
 #gull-match aside::before,#gull-match aside::after{content:"";position:absolute;z-index:-1;pointer-events:none}
 #gull-match aside::before{inset:4px;background:#211e19 var(--tile,none);box-shadow:0 4px 12px 3px #0009}
 #gull-match aside::after{inset:0;border:1px solid #806944;border-image:var(--ring,none) 68 40 48 / 68px 40px 48px / 0 repeat}
 #gull-match aside.lobby{top:48%;left:50%;transform:translate(-50%,-50%);width:min(394px,96vw)}
 #gull-match aside.invite{width:min(322px,96vw)}
 #gull-match .clock{font-variant-numeric:tabular-nums;color:#f5dc98;text-align:center;margin:0 12px 8px}
 #gull-match .clock.urgent{color:#ffa98a}
 #gull-match header{text-align:center;line-height:32px;color:#ffe4a3;min-height:32px;font-weight:bold}
 #gull-match main{margin:7px 12px 12px;min-height:76px;overflow:auto;scrollbar-color:#78684f #15120f;scrollbar-width:thin;text-align:center}
 #gull-match button{font:inherit;color:white;text-shadow:1px 1px #242015;height:24px;min-width:76px;padding:0 10px;margin:2px;cursor:pointer;background:#625336 var(--button,none) center/100% 100% no-repeat;border:0}
 #gull-match button:hover,#gull-match button:focus-visible{background-image:var(--hover,none);color:#fff7c5}
 #gull-match button:active{background-image:var(--press,none);padding-top:2px}
 #gull-match header button{position:absolute;top:8px;right:10px;width:16px;min-width:0;height:16px;padding:0;margin:0;background-image:var(--close,none)}
 #gull-match header button:hover{background-image:var(--closeHover,none)}
 #gull-match header button:active{background-image:var(--closePress,none)}
 #gull-match button[aria-pressed]{background-image:var(--tab,none);margin:1px 0 0;min-width:72px;color:#ccc}
 #gull-match button[aria-pressed=true]{background-image:var(--selected,none);color:white}
 #gull-match button[aria-pressed]:hover{filter:brightness(1.3)}
 #gull-match .row{padding:3px 7px;display:flex;align-items:center;justify-content:space-between;font-variant-numeric:tabular-nums;background:#161514bd;border-bottom:1px solid #756d575e;overflow-wrap:anywhere}
 #gull-match .row strong,#gull-match h2,#gull-match h3{color:#ffe0a2}
 #gull-match .row.me{color:#9df4dd}
 #gull-match h2,#gull-match h3{font-size:14px;font-weight:normal;margin:6px 0}
 #gull-match h3{background:#12100fa3;border-block:1px solid #716750;padding:3px}
 #gull-match p,#gull-match small{display:block;margin:7px 2px;font:inherit}
 #gull-match small{color:#cec7b6;font-size:12px}
 #gull-match .score{display:flex;gap:4px;justify-content:center;text-align:center;margin:6px 0}
 #gull-match .score div{flex:1;background:#0e1513aa;padding:5px;border:1px solid #746754;color:#fff;min-width:0;overflow-wrap:anywhere}
 #gull-match .score .active{border-color:#e3ba67;color:#ffdf89}
 #gull-match b{display:block;font:25px GullUI,Tahoma,sans-serif}
 #gull-match .legs{display:block;color:#ffdf89;font-size:12px;font-variant-numeric:tabular-nums}
 #gull-match .visit{display:block;background:#0c0a08a6;color:#ffde97;padding:4px}
 #gull-match .route{color:#8debc4}
 #gull-match .meter{height:9px;min-width:100px;position:relative;margin:7px 0;background:linear-gradient(90deg,#80341d,#c89741 54%,#37ad87 55% 65%,#c89741 66%,#80341d)}
 #gull-match i{position:absolute;height:15px;top:-3px;width:3px;background:white;box-shadow:0 0 4px #000}
 #gull-match .call{position:absolute;pointer-events:none;left:50%;top:74%;transform:translateX(-50%);white-space:nowrap;color:#ffeba5;padding:4px 18px;font:bold clamp(14px,2.4vh,24px) GullUI,Tahoma,sans-serif;text-shadow:1px 1px 2px #100a04;opacity:0}
 #gull-match .call.pop{animation:gull-hit 990ms ease-out}
 @keyframes gull-hit{0%{opacity:0}12%,72%{opacity:1}100%{opacity:0}}
 @media(max-aspect-ratio:6/5),(max-width:950px){
 #gull-match aside:not(.lobby){top:auto;bottom:1vh;right:2vw;width:96vw;max-height:max(128px,25vh)}
 #gull-match aside:not(.lobby) main{display:flex;gap:3px 6px;align-items:center;justify-content:center;flex-wrap:wrap}
 #gull-match aside:not(.lobby) :is(.score,p,h2,small){margin:0}
 #gull-match b{display:inline;margin-left:4px;font-size:16px}
 #gull-match .meter{flex:1 0 112px}
 }
 </style>
 <div class="aim" aria-label="Hold to draw and release to throw"><div class="sight" hidden></div></div>
 <div class="call" role="status"></div>
 <aside class="lobby"><header><span>Black Gull Darts</span><button aria-label="Close darts">&times;</button></header><main></main></aside>`;
	document.body.append( dialog );
	const shell = dialog.querySelector( "aside" )!,
		title = dialog.querySelector( "header span" )!,
		panel = dialog.querySelector( "main" )!,
		aim = dialog.querySelector<HTMLElement>( ".aim" )!,
		sight = dialog.querySelector<HTMLElement>( ".sight" )!;
	const call = dialog.querySelector<HTMLElement>( ".call" )!;
	// Start decoding on a separate task, outside the synchronous HUD update.
	skin ??= Promise.resolve().then( windowArt );
	void skin.then( art => {
		if ( dialog.isConnected ) {
			for ( const [name, url] of Object.entries( art ) ) {
				dialog.style.setProperty( "--" + name, "url(" + url + ")" );
			}
			dialog.querySelector( "header button" )!.textContent = "";
		}
	} ).catch( error => {
		skin = undefined;
		console.warn( "Dartboard art unavailable", error );
	} );
	let answered = false;
	const clock = document.createElement( "div" );
	clock.className = "clock";
	clock.hidden = true;
	shell.append( clock );
	let announced = visible?.Serial ?? 0;
	let frame = 0,
		key = "",
		held = 0,
		px = 0,
		py = 0,
		busy = 0,
		seen = false,
		canThrow = false,
		showRanks = false,
		tab = 0,
		lastShot = 0;
	/*
	================
	line
	================
	*/
	function line( tag: string, text: string, cls = "" ) {
		const el = document.createElement( tag );
		el.className = cls;
		el.textContent = text;
		panel.append( el );
		return el;
	}
	/*
	================
	action
	================
	*/
	function action( label: string, fn: () => void, selected?: boolean, parent: HTMLElement = panel ) {
		const button = line( "button", label );
		if ( parent !== panel ) parent.append( button );
		button.onclick = fn;
		if ( selected !== undefined ) button.setAttribute( "aria-pressed", String( selected ) );
	}
	/*
	================
	render
	================
	*/
	function render() {
		const state = hall;
		if ( !state || state.Room !== room ) {
			if ( seen ) {
				dialog.close();
				return;
			}
			panel.textContent = "Connecting to the house board…";
			return;
		}
		seen = true;
		const g = visible ?? state.Game;
		const mine = g?.Players.some( p => p.GID === gid );
		const current = g?.Players[g.Turn];
		const invite = state.Invite, choices = boardChoices( state, gid );
		const incoming = invite?.To === gid;
		const playing = !!g && !showRanks && !incoming && !state.Host;
		call.hidden = !playing;
		focusBoard( playing );
		shell.className = playing ? "" : incoming ? "lobby invite" : "lobby";
		title.textContent = incoming ? "Black Gull - Challenge" : "Black Gull - Darts";
		panel.replaceChildren();
		if ( incoming ) {
			answered = false;
			line(
				"p",
				(choices.invited?.Name ?? "A player") + " challenges you to 501. Double out, first to two legs. Accept?"
			);
			if ( mine && g && !g.Result ) line( "small", "Accepting ends your solo run." );
			action( "Accept", () => {
				answered = true;
				showRanks = false;
				send( op.accept, invite.From );
			} );
			action( "Decline", () => {
				answered = true;
				send( op.decline, 0 );
				if ( !mine ) dialog.close();
			} );
			return;
		}
		if ( invite?.From === gid ) {
			const name = state.People.find( p => p.GID === invite.To )?.Name;
			line( "p", "Waiting for " + (name ?? "your opponent") + " to answer." );
			action( "Cancel challenge", () => send( op.decline, 0 ) );
		}
		if ( playing && g ) {
			const solo = g.Players.length === 1;
			const progress = boardProgress( g, gid );
			line( "h2", progress.heading );
			const hits = g.Hits ?? [], last = hits.at( -1 );
			const { remaining } = progress;
			if ( last && announced !== g.Serial ) {
				announced = g.Serial;
				call.textContent = progress.transition || (g.Visit < 0 ?
					"Bust · score restored" :
					last.Points ?
					last.Label + "  ·  " + last.Points + " pts" :
					"Miss");
				call.classList.add( "pop" );
			}
			const scores = line( "div", "", "score" );
			scores.setAttribute( "aria-label", solo ? "Score" : "Points left and legs won" );
			g.Players.forEach( ( p, i ) => {
				const cell = document.createElement( "div" );
				if ( i === g.Turn && !g.Result ) cell.className = "active";
				cell.textContent = p.GID === gid ? "You" : p.Name;
				const n = document.createElement( "b" );
				n.textContent = String( g.Scores[i] );
				cell.append( n );
				if ( !solo ) {
					const won = document.createElement( "span" );
					won.className = "legs";
					won.textContent = "Legs " + progress.legs[i] + " / 2";
					cell.append( won );
				}
				scores.append( cell );
			} );
			line(
				"div",
				last ?
					hits.map( h => h.Label ).join( " + " ) + "  ·  " + (g.Visit < 0 ? "Bust" : g.Visit) :
					"First visit",
				"visit"
			);
			if ( progress.transition ) line( "small", progress.transition, "route" );
			if ( solo ) {
				const best = state.Solo?.[0]?.Best, score = g.Scores[0]!;
				if ( !g.Result && best !== undefined ) {
					line(
						"small",
						score > best ?
							"Ahead of the house record" :
							(best - score + 1) + " to beat the record · " + (SOLO_LENGTH - g.Count) + " left",
						"route"
					);
				}
				line(
					"small",
					"House record   " + (state.Solo?.[0]?.Best ?? "—") + "     /     Personal best   " +
						(state.Mine.Finished ? state.Mine.Best : "—")
				);
			}
			if ( !solo && !g.Result ) {
				const route = checkoutRoute( g.Scores[g.Turn]!, remaining );
				if ( route ) line( "small", "Finish · " + route, "route" );
			}
			line( "p", progress.status );
			if ( mine && !g.Result ) {
				if ( current?.GID === gid ) {
					line( "div", "", "meter" ).append( document.createElement( "i" ) );
					line(
						"small",
						"Hold to draw. Track the moving sight and release in the green. 90 seconds per dart."
					);
				}
				action( solo ? "End run" : "Resign", () => send( op.leave, 0 ) );
			}
			if ( g.Result && choices.solo ) action( "Play solo", () => send( op.solo, 0 ) );
			if ( g.Result && !solo && mine && !invite && !choices.spectator ) {
				const rival = g.Players.find( p => p.GID !== gid );
				if ( rival && choices.rivals.some( p => p.GID === rival.GID ) ) {
					action( "Rematch", () => send( op.invite, rival.GID ) );
				}
			}
			action( "Rankings and matches", () => {
				showRanks = true;
				key = "";
			} );
		} else {
			if ( g && !state.Host ) {
				action( g.Result ? "View result" : mine ? "Return to board" : "Watch live", () => {
					showRanks = false;
					key = "";
				} );
			}
			if ( state.Host ) {
				line( "h3", choices.cancel ? "Waiting for a challenger" : state.Host.Name + " opened a match" );
				line( "p", "501 · Double out · Best of three legs" );
				if ( choices.cancel ) {
					line(
						"small",
						"The next player to join this board will play you. Your invitation expires after one minute."
					);
					action( "Cancel match", () => send( op.leave, 0 ) );
				} else if ( choices.join ) {
					const host = choices.join;
					action( "Join " + host.Name, () => {
						showRanks = false;
						send( op.join, host.GID );
					} );
				}
			} else if ( choices.solo ) {
				line( "h3", "Solo" );
				line( "small", "Score as many points as possible in 20 darts." );
				action( "Play solo", () => {
					showRanks = false;
					send( op.solo, 0 );
				} );
			}
			if ( choices.spectator ) line( "small", "Stand up from your table to play or challenge another guest." );
			else if ( !state.Host && !invite ) {
				line( "h3", "Player vs. player" );
				line(
					"small",
					"First to two legs wins. Alternate who opens each leg at 501. Throw three darts per turn. Finish on a double or the bull. A bust restores your score for that turn."
				);
				if ( choices.host ) {
					action( "Open 501 match", () => send( op.host, 0 ) );
					line( "small", "Anyone at this board can join. Or challenge a player below." );
				}
				if ( !choices.rivals.length ) {
					line(
						"p",
						choices.host ? "No opponents available yet." : "Board occupied. Watch the match until it ends."
					);
				}
				for ( const p of choices.rivals ) {
					const row = line( "div", p.Name, "row" );
					action( "Challenge", () => send( op.invite, p.GID ), undefined, row );
				}
			}
			line( "h3", "House rankings" );
			action( "Solo scores", () => {
				tab = 0;
				key = "";
			}, tab === 0 );
			action( "PvP wins / losses", () => {
				tab = 1;
				key = "";
			}, tab === 1 );
			const rows = tab ? state.Pvp : state.Solo;
			if ( !rows?.length ) line( "p", tab ? "No duels finished yet." : "No completed runs yet." );
			rows?.forEach( ( row, i ) => {
				const el = line( "div", (i + 1) + "   " + row.Name, "row" );
				if ( row.Name === state.Mine.Name ) el.classList.add( "me" );
				const score = document.createElement( "strong" );
				score.textContent = tab ? row.Wins + " / " + row.Losses : String( row.Best );
				el.append( score );
			} );
		}
	}
	/*
	================
	update
	================
	*/
	function update( t: number ) {
		if ( !dialog.open ) return;
		const g = hall?.Game;
		const deadline = hall?.Deadline;
		clock.hidden = !deadline;
		if ( deadline ) {
			const remaining = Math.max( 0, Math.ceil( (deadline - Date.now()) / 1000 ) );
			const phase = hall?.Host ?
				"Open match" :
				hall?.Invite && (hall.Invite.To === gid || hall.Invite.From === gid) ?
				"Challenge" :
				"Throw";
			const label = phase + "  " + Math.floor( remaining / 60 ) + ":" +
				String( remaining % 60 ).padStart( 2, "0" );
			if ( clock.textContent !== label ) {
				clock.textContent = label;
				clock.classList.toggle( "urgent", remaining <= 10 );
			}
		}
		if ( g && g.Players.length === 2 && g.Players.some( p => p.GID === gid ) && g.Count === 0 && lastShot !== -1 ) {
			showRanks = false;
			lastShot = -1;
		}
		if ( match?.shot && lastShot !== g?.Serial ) {
			lastShot = g?.Serial ?? 0;
			const handover = g?.LegWon || g?.Thrower !== g?.Players[g?.Turn ?? 0]?.GID;
			busy = performance.now() + (handover ? HANDOVER_MS : NEXT_THROW_MS);
		}
		const id = JSON.stringify( [
			hall?.Room,
			hall?.People,
			hall?.Invite,
			hall?.Host,
			visible,
			hall?.Mine,
			hall?.Solo,
			hall?.Pvp,
			showRanks
		] );
		if ( key !== id ) {
			key = id;
			render();
		}
		canThrow = !!g && !g.Result && !!match && !match.shot && !showRanks && hall?.Invite?.To !== gid &&
			!hall?.Host && g.Players[g.Turn]?.GID === gid &&
			t >= busy;
		if ( !canThrow ) held = 0;
		sight.hidden = !canThrow || !px;
		aim.classList.toggle( "ready", canThrow );
		const offset = aimOffset( t, held ? t - held : 0 ), r = sightBox( innerWidth, innerHeight ).r;
		sight.classList.toggle( "ready", offset.power >= GREEN_START && offset.power <= GREEN_END );
		sight.style.transform = "translate(" + (px + r * offset.x) + "px," + (py + r * offset.y) + "px)";
		const meter = panel.querySelector( "i" );
		if ( meter ) meter.style.left = offset.power * 100 + "%";
		frame = requestAnimationFrame( update );
	}
	call.onanimationend = () => call.classList.remove( "pop" );
	aim.onpointermove = e => {
		if ( !e.isPrimary ) return;
		px = e.clientX;
		py = e.clientY;
	};
	aim.onpointerdown = e => {
		if ( !canThrow || held || e.button !== 0 || !e.isPrimary ) return;
		aim.setPointerCapture( e.pointerId );
		held = performance.now();
		px = e.clientX;
		py = e.clientY;
	};
	aim.onlostpointercapture = aim.onpointercancel = e => {
		if ( !e.isPrimary ) return;
		held = 0;
	};
	aim.onpointerup = e => {
		if ( !held || !canThrow || !aim.hasPointerCapture( e.pointerId ) ) return;
		const t = performance.now(), { cx, cy, r } = sightBox( innerWidth, innerHeight ), a = aimOffset( t, t - held );
		held = 0;
		busy = t + ACK_WAIT_MS;
		canThrow = false;
		send( op.throw, shotData( (e.clientX - cx) / r + a.x, (e.clientY - cy) / r + a.y ) );
	};
	dialog.querySelector( "header button" )!.addEventListener( "click", () => dialog.close() );
	dialog.onclose = () => {
		if ( hall?.Room === room && hall.Invite?.To === gid && !answered ) send( op.decline, 0 );
		focusBoard( false );
		cancelAnimationFrame( frame );
		dialog.remove();
	};
	dialog.showModal();
	update( performance.now() );
}
