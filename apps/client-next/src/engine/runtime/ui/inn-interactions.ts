import type { GameplayState, Pose } from "@/engine/contracts/gameplay";
import type { EntityState } from "@/engine/contracts/world";
import type { WorldViewSnapshot } from "@/engine/contracts/runtime";
import type { UiRect } from "@/engine/contracts/ui";
import { regionRelativeXZ, worldDelta } from "@/engine/foundation/world/world-space";
import { innPoint, roomAt, innLocal, pierAt, berthIndex } from "@/engine/foundation/gameplay/tavern-walk";
import { tableSeats, guestSeats, nearestSeat, dishes } from "@/engine/foundation/gameplay/tavern-dining";
const seats = tableSeats();
import { service } from "@/engine/foundation/gameplay/tavern-crowd";
import { ticketFor, menu, createService } from "@/engine/foundation/gameplay/table-service";

export function screenPoint(
	p: Pick<Pose, "regionId" | "x" | "y" | "z">,
	view: Pick<WorldViewSnapshot, "matrix" | "originRegion">,
	w: number,
	h: number
) {
	const [x, z] = regionRelativeXZ( view.originRegion, p ), y = p.y, m = view.matrix;
	const d = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
	const depth = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
	if ( d <= 0 || depth < 0 || depth > d ) return;
	const left = Math.round( (1 + (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / d) * w / 2 );
	const top = Math.round( (1 - (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / d) * h / 2 );
	if ( left < 12 || top < 12 || left > w - 12 || top > h - 12 ) return;
	return [ left, top ] as const;
}
export function boardable(
	game: Pick<GameplayState, "pose" | "boat" | "localGid" | "ships" | "darts" | "waitress" | "inventory">
) {
	const p = game.pose;
	if ( !p || game.boat !== 1 || roomAt( p ) ) return [];
	return (game.ships ?? []).flatMap( s => {
		if ( !s.board ) return [];
		const slot = berthIndex( s.pose );
		// The street and veranda share pier collision, but neither is a berth.
		// Keep the owner's return route available from the veranda.
		if ( slot >= 0 && (!pierAt( p ) || innLocal( p ).z < (s.gid === game.localGid ? -3 : 32)) ) return [];
		const local = innLocal( s.pose );
		const point = slot >= 0 ? innPoint( local.x, local.z - 17, 78 ) : s.pose;
		const name = s.gid === game.localGid ? "Return to ship" : "Board " + s.name + " (100 gold)";
		return [ {
			id: "boat-board:" + s.gid,
			label: slot < 0 ? name : name + "  (" + (slot + 1) + ")",
			point,
			height: slot < 0 ? 70 : 18,
			distance: Math.hypot( ...worldDelta( p, point ) )
		} ];
	} ).sort( ( a, b ) => a.distance - b.distance );
}

export function innMarkers(
	game: Pick<GameplayState, "pose" | "boat" | "localGid" | "ships" | "darts" | "waitress" | "inventory">,
	entities: readonly EntityState[],
	view: Pick<WorldViewSnapshot, "matrix" | "originRegion">,
	w: number,
	h: number,
	invited: boolean,
	now: number,
	ships = boardable( game ),
	{ serviceFrame, shiftTime } = createService()
) {
	const markers: { id: string; label: string; rect: UiRect; body?: UiRect; }[] = [];
	const p = game.pose, room = roomAt( p );
	if ( !p || game.boat !== 1 || (!room && !pierAt( p ) && !ships.length) ) return markers;
	const me = entities.find( e => e.gid === game.localGid );
	if ( !me || me.mountedOn || me.appearanceState?.[0] === 2 ) return markers;
	const seated = me.movementMode === 4;
	const local = innLocal( p );
	const put = (
		id: string,
		label: string,
		point: Pick<Pose, "regionId" | "x" | "y" | "z">,
		height: number,
		body = false
	) => {
		const xy = screenPoint( { ...point, y: point.y + height }, view, w, h );
		if ( !xy ) return;
		const x = xy[0];
		let y = xy[1];
		const base = body ? screenPoint( point, view, w, h ) : undefined;
		// Keep each badge individually clickable when several project to one spot.
		const occupied = ( v: number ) =>
			markers.some( m => Math.abs( m.rect[0] + 14 - x ) < 28 && Math.abs( m.rect[1] + 14 - v ) < 28 );
		if ( !body && occupied( y ) ) {
			if (
				id.startsWith( "boat-board:" ) ||
				id.startsWith( "inn-seat:" ) && !seats[Number( id.slice( 9 ) )]?.longTable &&
					markers.some( m =>
						m.id.startsWith( "inn-seat:" ) && Math.abs( m.rect[0] + 14 - x ) < 28 &&
						Math.abs( m.rect[1] + 14 - y ) < 28
					)
			) return;
			const clear = [ y - 29, y + 29, y - 58 ].find( v => v >= 14 && v < h - 14 && !occupied( v ) );
			if ( clear !== undefined ) y = clear;
			else if ( id.startsWith( "inn-seat:" ) ) return;
		}
		markers.push( {
			id,
			label,
			rect: [ x - 14, y - 14, 28, 28 ],
			body: base && base[1] > y + 14 ? [ x - 14, y + 14, 28, base[1] - y - 14 ] : undefined
		} );
	};
	if ( !seated ) {
		for ( const ship of ships ) if ( ship.distance < 950 ) put( ship.id, ship.label, ship.point, ship.height );
	}
	if ( !room && (!pierAt( p ) || local.z > 36) ) return markers;
	const trip = serviceFrame( now ), server = trip?.frame ?? service( shiftTime() );
	const ticket = ticketFor( game.waitress, game.localGid, now );
	if ( (trip?.room ?? 1) === room ) {
		put(
			seated && !ticket ? "inn-call" : "inn-waitress",
			seated && !ticket ? "Call waitress" : "Waitress",
			server.pose,
			22,
			true
		);
	}
	if ( !room && !seated ) {
		const lin = entities.find( e => e.gid === 289603 );
		if ( lin ) put( "inn-hire", "Hire a ship", lin, 23 );
	}
	if ( room === 1 && !seated ) {
		const bram = entities.find( e => e.gid === 289601 ), kali = entities.find( e => e.gid === 289602 );
		if ( invited ) put( "kali-invite", "Kali's invitation", innPoint( 39, -19, 234.3 ), 23 );
		else if ( kali ) put( "kali", "Talk to Kali", kali, 22 );
		if ( bram ) put( "bram", "Talk to Bram", bram, 25 );
	}
	if ( seated && game.darts?.Room === room && game.darts.Game && !game.darts.Game.Result ) {
		put( "gull-darts", "Watch darts", innPoint( room ? 30 : 32, room ? -31.8 : -1.8, 230 ), 23 );
	}
	if ( seated ) {
		const seat = seats[nearestSeat( p )];
		if ( seat ) {
			put(
				"inn-table",
				ticket?.stage === "queued" ? "Queue position " + ticket.position : "Table service",
				seat.pose,
				25
			);
		}
	} else {
		const used = new Set<number>( guestSeats );
		for ( const other of entities ) {
			if ( other.kind === "player" && other.movementMode === 4 ) used.add( nearestSeat( other ) );
		}
		const playing = game.darts?.Game?.Players.some( a => a.GID === game.localGid ) && !game.darts.Game.Result;
		if ( !playing && game.darts?.Host?.GID !== game.localGid ) {
			const distance = ( s: typeof seats[number] ) => Math.hypot( s.edge - local.x, s.z - local.z );
			for ( const [i, s] of [ ...seats.entries() ].sort( ( a, b ) => distance( a[1] ) - distance( b[1] ) ) ) {
				if (
					s.room !== room || used.has( i ) || Math.abs( p.y - s.floor ) > 5 ||
					distance( s ) > 42
				) continue;
				put(
					"inn-seat:" + i,
					s.longTable ? "Sit at the long table" : "Sit on bench",
					s.pose,
					room === 2 ? 9 : 13
				);
			}
		}
		if ( room ) {
			put(
				"inn-stairs",
				room === 1 ? "Go upstairs" : "Go downstairs",
				innPoint( room === 1 ? -14 : 12, -42, room === 1 ? 230 : 295 ),
				12
			);
		}
		const westEntrance = !room && local.x <= -55 && local.z < -3;
		if ( room === 1 || westEntrance ) {
			put( "inn-west", room ? "Street exit" : "Enter tavern", innPoint( -55, -17, 230 ), 12 );
		}
		if ( !westEntrance && room !== 2 ) {
			put( "inn-front", room ? "River exit" : "Enter tavern", innPoint( 14, -3, 230 ), 12 );
		}
		if (
			game.darts?.Room === room && (room === 1 || local.z <= 32) &&
			game.darts.People.some( a => a.GID === game.localGid )
		) {
			const label = game.darts.Host ?
				game.darts.Host.GID === game.localGid ?
					"Waiting for opponent" :
					"Join " + game.darts.Host.Name + " at darts" :
				game.darts.Game ?
				"Darts match" :
				"Play darts";
			put( "gull-darts", label, innPoint( room ? 30 : 32, room ? -31.8 : -1.8, 230 ), 23 );
		}
	}

	return markers;
}

export function diningPage(
	game: Pick<GameplayState, "pose" | "boat" | "localGid" | "ships" | "darts" | "waitress" | "inventory">,
	seated: boolean,
	now: number
) {
	const t = ticketFor( game.waitress, game.localGid, now ), stage = t?.stage;
	const rows: { id: string; label: string; }[] = [];
	if ( !seated ) return { prompt: "Take a free bench, traveller. Ring the bell when you're ready.", rows };
	const prompt = stage ?
		{
			queued: "You're number " + t.position + " in line. I'll be with you shortly.",
			call: "Coming! Let me slip past these sailors.",
			menu: "Hot dumplings or a cup of tea? Pay me when I bring your order.",
			pickup: "Bram has your order. I'll fetch it from the bar.",
			return: "Make a little room for your " + menu[t.slot]?.toLowerCase() + ".",
			pay: "Here we are. I'll take the coin now.",
			served: "Enjoy your " + menu[t.slot]?.toLowerCase() + "!",
			failed: "Back to the bar it goes. Check your purse and leave room in your bag."
		}[stage] :
		"Ring for supper, or unpack a meal you bought at the bar.";
	if ( !stage ) rows.push( { id: "inn-call", label: "Call the waitress." } );
	if ( stage === "menu" ) {
		menu.forEach( ( name, slot ) => {
			const price = slot % 2 ? 400 : 200;
			rows.push( { id: "inn-order:" + slot, label: name + "   " + price + " gold" } );
		} );
	}
	if ( stage && [ "queued", "call", "menu", "pickup", "return" ].includes( stage ) ) {
		rows.push( { id: "inn-cancel", label: "Never mind, thank you." } );
	}
	if ( stage !== "menu" ) {
		for ( const dish of dishes ) {
			const n = game.inventory.reduce(
				( sum, item ) => sum + (item.slot >= 13 && item.refObjId === dish.id ? item.quantity : 0),
				0
			);
			if ( n ) rows.push( { id: "inn-meal:" + dish.id, label: dish.action + " (" + n + ")" } );
		}
	}
	rows.push( { id: "inn-stand", label: "Stand up." } );
	return { prompt: prompt + (t?.eta ? " (" + t.eta + "s)" : ""), rows };
}
