/*
===========================================================================

runtime-report-context.ts - what a bug report says about this session

A player's bug report carries the session's phase, its incident and how
that incident was delivered, the shard, the local player's position and
the running build. The composed report is filed through the session
owner as a command (#4109): each filing gets its own operation id, and
the reporter's wait reads the answer from the session state the host
publishes.

===========================================================================
*/
import type { BugReportField } from "@/engine/contracts/bug-report";
import type { GameplayState } from "@/engine/contracts/gameplay";
import type { SessionCommand, SessionState } from "@/engine/contracts/session";
import type { EntityState } from "@/engine/contracts/world";

// Region ids are shown the way the native tools print them.
const HEX = 16;
// Coordinates are shown to a tenth of a unit.
const POSITION_DIGITS = 1;

type BugReportCommand = Extract<SessionCommand, { kind: "bug-report"; }>;

/*
================
ReportFiling

The composed report: its text, the diagnostics archive, and the clip or
screenshot.
================
*/
export type ReportFiling = {
	readonly description: string;
	readonly meta: string;
	readonly diagnostics?: Blob | null;
	readonly media?: { readonly field: NonNullable<BugReportCommand["mediaField"]>; readonly blob: Blob; } | null;
};

/*
================
ReportContextPorts
================
*/
export type ReportContextPorts = {
	session(): SessionState | null;
	gameplay(): GameplayState | null | undefined;
	read( gid: number ): EntityState | undefined;
	runningEntry(): string | null;
	file( command: BugReportCommand ): void;
};

/*
================
position
================
*/
function position( local: EntityState ): string {
	return `region 0x${local.regionId.toString( HEX ).toUpperCase()} ` +
		`(${local.x.toFixed( POSITION_DIGITS )}, ${local.y.toFixed( POSITION_DIGITS )}, ${
			local.z.toFixed( POSITION_DIGITS )
		})`;
}

/*
================
createReportContext
================
*/
export function createReportContext( ports: ReportContextPorts ) {
	let operation = 0;

	/*
	================
	incidentFields
	================
	*/
	function incidentFields( session: SessionState | null ): BugReportField[] {
		if ( !session?.incidentID ) return [];
		return [
			{ name: "Incident", value: session.incidentID },
			{ name: "Incident delivery", value: session.incidentDelivery ?? "not sent" }
		];
	}

	return {
		/*
		================
		context
		================
		*/
		context(): readonly BugReportField[] {
			const session = ports.session(), game = ports.gameplay();
			const local = game?.localGid ? ports.read( game.localGid ) : undefined;
			return [
				{ name: "Phase", value: session?.phase ?? "starting" },
				...incidentFields( session ),
				...(session?.nativeServerName ? [ { name: "Shard", value: session.nativeServerName } ] : []),
				...(local ? [ { name: "Position", value: position( local ) } ] : []),
				{ name: "Build", value: ports.runningEntry() ?? "development" }
			];
		},
		/*
		================
		file

		Files one composed report; answers its operation id.
		================
		*/
		file( parts: ReportFiling ): number {
			const operationId = ++operation;
			ports.file( {
				kind: "bug-report",
				operationId,
				description: parts.description,
				meta: parts.meta,
				...(parts.diagnostics ? { diagnostics: parts.diagnostics } : {}),
				...(parts.media ? { mediaField: parts.media.field, media: parts.media.blob } : {})
			} );
			return operationId;
		}
	};
}
