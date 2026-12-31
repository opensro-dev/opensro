import { createHarbour } from "@/engine/foundation/gameplay/harbour";
import * as board from "./dart-session";
import * as darts from "./dart-scene";
import * as kali from "./kali-scene";
export const harbour = createHarbour( {
	get match() {
		return darts.match;
	},
	get focused() {
		return darts.focused;
	},
	get invited() {
		return board.invited;
	},
	get performanceStart() {
		return kali.performanceStart;
	},
	get residentSilks() {
		return kali.residentSilks;
	},
	silkTouch: kali.silkTouch,
	residentDetail: kali.residentDetail,
	meetKali: kali.meetKali,
	kaliCamera: kali.kaliCamera,
	syncBoard: board.syncBoard
} );
