import { invited as kaliInvited } from "../dart-session";
import { meetKali } from "../kali-scene";
import { roomAt, innLocal, parked, pierAt } from "@/engine/foundation/gameplay/tavern-walk";
import { finishingMeal } from "../dining";
import { npcGid } from "@/engine/foundation/gameplay/npc-dialogue";
import { badgePath } from "./inn-badges";
import { boardable, innMarkers, diningPage } from "./inn-interactions";
import { dishes, nearestSeat } from "@/engine/foundation/gameplay/tavern-dining";
import { createTavernTalk } from "@/engine/foundation/gameplay/tavern";
import { BOARD_BOAT } from "@/engine/foundation/gameplay/fleet";
import { RETURN_BOAT } from "@/engine/foundation/gameplay/boat";
import type { UiPorts, WindowPaints } from "./ui-ports";
import type { UiView, UiRect } from "@/engine/contracts/ui";
import type { UiAuthoredFrame } from "./frame/frame-contract";
import type { SessionCommand } from "@/engine/contracts/session";
import { drawNpcTalkWindow } from "./hud/npc-talk-window";

export function createInnHud(
	ports: UiPorts,
	sendGameplay: ( command: Extract<SessionCommand, { kind: "gameplay"; }>["command"] ) => void,
	sound: NonNullable<UiPorts["sound"]>,
	invalidate: () => void
) {
	const tavernTalk = createTavernTalk();
	let innDialog: "kali" | "table" | undefined, lastOffer = "", lastMenu = "", innRefresh = 0;
	const performanceChoice = { id: "inn-show", label: "Show me the performance. (18+)" };
	function activate( id: string, view: UiView | null ) {
		if ( id === "inn-hire" ) {
			sendGameplay( { kind: "select", gid: 289603, world: true } );
			return true;
		}
		if ( id === "bram" || id === "kali" ) {
			sendGameplay( { kind: "select", gid: id === "bram" ? 289601 : 289602, world: true } );
			return true;
		}
		if ( innDialog && (id === "npc-close" || id === "npc-talkend") ) {
			innDialog = undefined;
			invalidate();
			return true;
		}
		if ( id === "kali-invite" || id === "inn-table" || id === "inn-waitress" ) {
			innDialog = id === "kali-invite" ? "kali" : "table";
			invalidate();
			sound( "open" );
			return true;
		}
		if ( id === "inn-show" && kaliInvited ) {
			innDialog = undefined;
			if ( view?.gameplay?.npcConversation?.phase === "menu" ) sendGameplay( { kind: "npc-close" } );
			invalidate();
			meetKali( true );
			return true;
		}
		if (
			id === "inn-call" || id === "inn-cancel" || id === "inn-stand" || id.startsWith( "inn-order:" ) ||
			id.startsWith( "inn-meal:" )
		) {
			innDialog = id === "inn-call" ? "table" : undefined;
			invalidate();
		}

		if ( !view ) return false;
		if ( id.startsWith( "npc-inn:" ) ) {
			const conversation = view.gameplay?.npcConversation;
			if ( conversation?.phase === "menu" && tavernTalk.choose( conversation.gid, id ) ) {
				if ( id === "npc-inn:play" ) sound( "quest" );
				if ( id.startsWith( "npc-inn:guess-" ) ) sound( "open" );
				invalidate();
			}
			return true;
		}

		if ( id === "gull-darts" ) {
			if ( view.gameplay ) {
				ports.darts?.(
					view.gameplay.localGid,
					roomAt( view.gameplay.pose ),
					( op, data ) => sendGameplay( { kind: "darts", op, data } )
				);
			}
			return true;
		}
		if ( id.startsWith( "inn-seat:" ) ) {
			sendGameplay( { kind: "inn-seat", seat: Number( id.slice( 9 ) ) } );
			return true;
		}
		if ( id === "inn-call" || id === "inn-cancel" || id.startsWith( "inn-order:" ) ) {
			const game = view.gameplay;
			if ( game?.pose && view.entities.some( e => e.gid === game.localGid && e.movementMode === 4 ) ) {
				sendGameplay( {
					kind: "inn-service",
					data: id === "inn-call" ? 0 : id === "inn-cancel" ? 1 : 2 + Number( id.slice( 10 ) )
				} );
			}
			return true;
		}
		if ( id === "inn-stand" ) {
			sendGameplay( { kind: "action-command", id: 1000 } );
			return true;
		}
		if ( id.startsWith( "inn-meal:" ) ) {
			const game = view.gameplay, ref = Number( id.slice( 9 ) );
			const row = game?.inventory.find( item => item.slot >= 13 && item.refObjId === ref && item.quantity > 0 );
			if (
				row && game?.pose && !finishingMeal( game.localGid, performance.now() / 1000 ) &&
				nearestSeat( game.pose ) >= 0 && dishes.some( d => d.id === ref ) &&
				view.entities.some( e => e.gid === game.localGid && e.movementMode === 4 ) && !game.inventoryPending
			) {
				sendGameplay( { kind: "item-use", slot: row.slot } );
			}
			return true;
		}
		if ( id === "inn-west" || id === "inn-front" || id === "inn-stairs" ) {
			sendGameplay( {
				kind: "inn-walk",
				passage: id === "inn-west" ? "west" : id === "inn-front" ? "front" : "stairs"
			} );
			return true;
		}
		if ( id.startsWith( "boat-board:" ) ) {
			const gid = Number( id.slice( 11 ) );
			if ( view.gameplay?.boat === 1 && view.gameplay.ships?.some( s => s.gid === gid && s.board ) ) {
				const ship = view.gameplay.ships.find( s => s.gid === gid );
				if ( ship && parked( ship.pose ) ) sendGameplay( { kind: "dock", target: gid } );
				else sendGameplay( { kind: "travel-gate", gid, type: 2, target: BOARD_BOAT } );
			}
			return true;
		}
		if ( id === "boat-helm" && view.gameplay?.deck ) {
			sendGameplay( { kind: "boat-helm" } );
			return true;
		}
		if ( id === "inn-land" && view.gameplay?.localGid ) {
			sendGameplay( { kind: "dock" } );
			return true;
		}
		if ( id === "boat-return" && view.gameplay?.boat === 2 && view.gameplay.localGid ) {
			sendGameplay( { kind: "travel-gate", gid: view.gameplay.localGid, type: 2, target: RETURN_BOAT } );
			return true;
		}
		return false;
	}
	function step( next: UiView, now: number ) {
		const inn = next.gameplay?.npcConversation;
		const house = next.session?.phase === "world" && next.gameplay?.boat === 1 ? next.gameplay : undefined;
		const match = house?.darts;
		const offer = match?.Invite && match.Invite.To === house?.localGid ?
			"i" + match.Invite.From :
			match?.Game?.Players.length === 2 && !match.Game.Result &&
				match.Game.Players.some( a => a.GID === house?.localGid ) ?
			"p" + match.Game.Players.map( a => a.GID ).join( "-" ) :
			"";
		if ( offer !== lastOffer ) {
			lastOffer = offer;
			if ( offer && house && match ) {
				innDialog = undefined;
				ports.darts?.(
					house.localGid,
					match.Room,
					( op, data ) => sendGameplay( { kind: "darts", op, data } )
				);
			}
		}
		const trip = house?.waitress?.Trip;
		const menuKey = trip && trip.GID === house?.localGid && (trip.Stage === "menu" || trip.Stage === "served") ?
			trip.Stage + trip.Start :
			"";
		if ( menuKey && menuKey !== lastMenu ) innDialog = "table";
		lastMenu = menuKey;
		if (
			!house?.pose ||
			(!roomAt( house.pose ) && !pierAt( house.pose ) && !house.ships?.some( s => s.board )) ||
			inn && inn.phase !== "closed" ||
			innDialog === "kali" && !kaliInvited
		) {
			if ( innDialog ) {
				innDialog = undefined;
				invalidate();
			}
		} else if ( now >= innRefresh ) {
			invalidate();
			innRefresh = now + 33;
		}

		tavernTalk.observe(
			next.session?.phase === "world" && next.gameplay?.boat === 1 && inn?.phase === "menu" ?
				inn.gid :
				undefined
		);
	}
	function draw( drawFrame: UiAuthoredFrame, winDraw: WindowPaints, next: UiView, panel: boolean ) {
		const { w, h, text, resources, paths, controls, quads, hover, white, hud: hudData, copy: hudCopy } = drawFrame;
		const game = next.gameplay;
		const button = ( id: string, value: string, x: number, y: number, width: number, disabled = false ) =>
			winDraw.button( drawFrame, { id, value, x, y, width, disabled } );
		if ( game?.boat === 1 ) {
			const room = roomAt( game.pose );
			const player = next.entities.find( e => e.gid === game.localGid );
			const atTable = !!game.pose && player?.movementMode === 4 && nearestSeat( game.pose ) >= 0;
			const ships = atTable ? [] : boardable( game );
			const snapshot = ports.innView?.();
			if (
				snapshot && !innDialog && (!game.npcConversation || game.npcConversation.phase === "closed") &&
				!panel
			) {
				const markers = innMarkers(
					game,
					next.entities,
					snapshot,
					w,
					h,
					kaliInvited,
					performance.now() / 1000,
					ships
				);
				if ( ships[0] && !markers.some( m => m.id.startsWith( "boat-board:" ) ) ) {
					button( ships[0].id, ships[0].label, Math.floor( w / 2 ) - 104, 56, 208 );
				}
				for ( const marker of markers ) {
					const id = marker.id;
					const hot = hover === id;
					const icon = id === "inn-stairs" && room === 2 ? "inn-down" : id;
					const normal = badgePath( icon, false ), focus = badgePath( icon, true );
					paths.push( normal, focus );
					if ( !resources.size( normal ) ) continue;
					winDraw.rect( drawFrame, {
						r: marker.rect,
						color: white,
						textureId: hot && resources.size( focus ) ? focus : normal
					} );
					const [x, y, width, height] = marker.rect;
					controls.push( {
						id,
						rect: [ x, y, width, height + (marker.body?.[3] ?? 0) ],
						kind: "button",
						label: marker.label
					} );
					if ( hot ) {
						const tw = text.run( marker.label, 0 ).width + 14;
						const box: UiRect = [
							Math.max( 0, Math.min( w - tw, x + width / 2 - tw / 2 ) ),
							Math.max( 0, y - 21 ),
							tw,
							20
						];
						winDraw.rect( drawFrame, { r: box, color: [ .08, .04, .01, .91 ] } );
						quads.push(
							...text.quads( marker.label, box, box, [ 1, .87, .55, 1 ], {
								fontIndex: 0,
								hAlign: 1,
								vAlign: 1
							} )
						);
					}
				}
			}
			if ( innDialog && hudData ) {
				const kali = innDialog === "kali";
				const page = kali ?
					{
						prompt: "Sixty-nine in three. Bram owes me a cup of wine. Care to stay?",
						rows: [ performanceChoice ]
					} :
					diningPage( game, atTable, performance.now() / 1000 );
				drawNpcTalkWindow( drawFrame, winDraw, {
					hud: hudData,
					conversation: { phase: "menu", gid: npcGid( kali ? 289602 : 289618 ), dialogueRevision: 0 },
					name: kali ? "Courtesan Kali" : "Black Gull - Table Service",
					menu: { prompt: page.prompt, canTalk: false, attendantRows: page.rows },
					copy: s => s === "UIIT_STT_NPC_CHATTING_WND_TALKEND" ? "Close" : hudCopy( s ),
					top: 0
				} );
			}
		}
		if ( game?.boat === 2 ) {
			const centre = Math.floor( w / 2 );
			if ( game.pose ) {
				const p = innLocal( game.pose );
				if ( parked( game.pose ) ) button( "inn-land", "Walk ashore", centre - 70, 84, 141 );
				else if (
					!game.passenger && game.deck?.mode === "helm" && p.x >= -205 && p.x <= 335 && p.z >= 60 &&
					p.z <= 320
				) {
					button(
						"inn-land",
						game.berth === 0 ?
							"Harbour full - retry" :
							game.berth ?
							"Approaching berth " + game.berth :
							"Dock at Black Gull",
						centre - 94,
						84,
						188,
						!!game.berth
					);
				}
			}
			const mode = game.deck?.mode;
			if ( !game.passenger ) {
				button(
					"boat-helm",
					mode === "helm" ? "Walk on deck" : mode === "return" ? "Cancel return" : "Take the helm",
					centre - 144,
					56,
					141
				);
			}
			button(
				"boat-return",
				game.passenger ? "Return to shore" : "Return to ferry",
				game.passenger ? centre - 70 : centre + 3,
				56,
				141
			);
		}
	}
	return { activate, step, draw, tavernTalk, performanceChoice };
}
