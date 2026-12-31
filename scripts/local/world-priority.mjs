// The local simulator shares Windows with compilers and the game browser.
// One step above normal keeps periodic world work runnable during builds.
// Never request high or real-time scheduling. A restricted host can refuse.
import { constants, setPriority } from "node:os";

export function prioritizeLocalWorld( pid ) {
	if ( process.platform !== "win32" || !Number.isInteger( pid ) || pid <= 0 ) return;
	try {
		setPriority( pid, constants.priority.PRIORITY_ABOVE_NORMAL );
	} catch ( error ) {
		console.warn( "[gameworld] Keeping inherited process priority", error.message );
	}
}
