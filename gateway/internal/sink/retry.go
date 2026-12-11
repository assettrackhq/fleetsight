package sink

import (
	"math/rand/v2"
	"time"
)

// retryClock times the replay that follows a failure: soon at first, then at doubling gaps
// up to max while the backlog stays, so a blip costs about a second and an outage is probed
// no faster than the slow timer. Every wait is spread over half to one and a half times its
// length, so gateways that lost the platform together do not come back together. It belongs
// to the goroutine running Run.
type retryClock struct {
	first, max, wait time.Duration
	at               time.Time
}

func newRetryClock(first, max time.Duration) *retryClock {
	return &retryClock{first: first, max: max, wait: first}
}

// arm schedules a replay if none is scheduled yet.
func (r *retryClock) arm(now time.Time) {
	if r.at.IsZero() {
		r.at = now.Add(min(jittered(r.wait), r.max))
	}
}

func (r *retryClock) due(now time.Time) bool { return !r.at.IsZero() && !now.Before(r.at) }

// failed is a replay that left the backlog standing.
func (r *retryClock) failed(now time.Time) {
	r.wait = min(r.wait*2, r.max)
	r.at = now.Add(min(jittered(r.wait), r.max))
}

// clear is a replay that emptied the backlog: the next failure starts from the short wait.
func (r *retryClock) clear() { r.wait, r.at = r.first, time.Time{} }

func jittered(d time.Duration) time.Duration {
	return d/2 + rand.N(d)
}
