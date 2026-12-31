import { createDiners } from "./diners";
import { createService } from "./table-service";
import { createDining } from "../animation/tavern-dining";
import { createPipa } from "../animation/kali-pipa";
import type { DartsScene } from "./dart-geometry";
import type { Hall } from "./darts";
import type { WorldCamera } from "@/engine/contracts/scene";
import type { createSilkTouch } from "../animation/kali-touch";

export interface InnScene {
	readonly match?: DartsScene;
	readonly focused: boolean;
	readonly invited: boolean;
	readonly performanceStart: number;
	readonly residentSilks?: ImageBitmap[];
	readonly silkTouch: ReturnType<typeof createSilkTouch>;
	residentDetail(): ArrayBuffer | undefined;
	meetKali( play?: boolean ): void;
	kaliCamera( region: number ): WorldCamera;
	syncBoard( state: Hall | undefined, now: number, gid?: number ): void;
}
export function createHarbour( scene?: InnScene ) {
	const meals = createDining();
	return { scene, meals, pipa: createPipa(), ...createDiners( meals ), ...createService() };
}
export type Harbour = ReturnType<typeof createHarbour>;
