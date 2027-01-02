import type { Hall, Round } from "@/engine/foundation/gameplay/darts";
import { match, beginDarts, endDarts, advanceDarts, impact } from "./dart-scene";
import { boardFace } from "./platform/dart-face";

let loading = false, serial = 0;
export let hall: Hall | undefined;
export let visible: Round | null = null;
let previousName = "", previousWin = false;
export let invited = false;
export function syncBoard( state: Hall | undefined, now: number, gid?: number ) {
	const name = state?.People.find( p => p.GID === gid )?.Name ?? "";
	if ( name !== previousName ) {
		previousName = name;
		previousWin = false;
		// Preserve previously earned local invitations without writing to shared records.
		try {
			previousWin = !!name && localStorage.getItem( "black-gull.wager.v1." + name ) === "won";
		} catch {}
	}
	invited = previousWin || !!state?.Mine.Secret;
	hall = state;
	const game = state?.Game;
	if ( match && (!game || state?.Room !== match.room) ) {
		endDarts();
		serial = 0;
		visible = null;
	}
	if ( !state || !game ) return;
	if ( !match ) {
		if ( !loading ) {
			loading = true;
			void createImageBitmap( boardFace() ).then( image => {
				if ( hall?.Game ) beginDarts( hall.Game.Players[hall.Game.Turn]!.GID, hall.Room, image, () => {} );
				else image.close();
			} ).finally( () => {
				loading = false;
			} );
		}
		return;
	}
	const stage = match;
	advanceDarts( now );
	if ( game.Serial !== serial ) {
		const hits = (game.Hits ?? []).map( h => ({ x: h.X, y: h.Y }) );
		serial = game.Serial;
		stage.shot = undefined;
		if ( serial && hits.length ) {
			stage.gid = game.Thrower;
			stage.player = game.Players[0]!.GID === stage.gid ? 0 : 1;
			stage.marks = hits.slice( 0, -1 );
			stage.shot = {
				elapsed: 0,
				hit: hits.at( -1 )!,
				onLand() {
					stage.marks = hits;
					visible = game;
				}
			};
		}
	}
	if ( !stage.shot || stage.shot.elapsed >= impact ) visible = game;
	if ( !stage.shot ) {
		stage.gid = game.Players[game.Turn]!.GID;
		if ( !serial ) {
			stage.marks = [];
			stage.player = 0;
		}
	}
}
