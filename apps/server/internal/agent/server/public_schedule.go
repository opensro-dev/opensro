/*
===========================================================================

public_schedule.go - the public schedule feed through the Agent origin

Port-only, not native (#5856). The browser client reads the week's events
(GET /public/v1/schedule, the #3520 feed) from the origin it already calls,
the Agent's (/api on the web edge and the dev server). The feed lives on
the GameWorld's loopback public API (SRO_PUBLIC_API_ADDR), which no edge
exposes, so before this route the in-game Event Schedule and maintenance
notice got 404 everywhere. The Agent relays this one read to the default
shard's catalogued publicApiUrl: GET only, bounded in time and size, the
answer passed through as it came. A shard without publicApiUrl answers 404,
as the route did before.

===========================================================================
*/

package agentserver

import (
	"context"
	"io"
	"net/http"
	"time"
)

// publicSchedulePath is the route the client reads and the public API serves.
const publicSchedulePath = "/public/v1/schedule"

// publicScheduleTimeout bounds one relay, the public API's own cache answers
// in well under it.
const publicScheduleTimeout = 3 * time.Second

// publicScheduleMaxBytes bounds the relayed body: a week of events is a few
// kilobytes.
const publicScheduleMaxBytes = 256 << 10

/*
================
handlePublicSchedule
================
*/
func (server *Server) handlePublicSchedule(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	upstream := server.catalog.Default().PublicAPIURL
	if upstream == "" {
		http.NotFound(w, r)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), publicScheduleTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, upstream+publicSchedulePath, nil)
	if err != nil {
		http.Error(w, "schedule unavailable", http.StatusBadGateway)
		return
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		http.Error(w, "schedule unavailable", http.StatusBadGateway)
		return
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, publicScheduleMaxBytes+1))
	if err != nil || len(body) > publicScheduleMaxBytes {
		http.Error(w, "schedule unavailable", http.StatusBadGateway)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if cache := response.Header.Get("Cache-Control"); cache != "" {
		w.Header().Set("Cache-Control", cache)
	}
	w.WriteHeader(response.StatusCode)
	_, _ = w.Write(body)
}
