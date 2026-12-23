// Holding reports while a connection waits for the recorder's time zone.
package zone

import "time"

// Hold keeps items in arrival order while a connection waits for its recorder's zone. Bounds
// of zero leave that side unlimited.
type Hold[T any] struct {
	active   bool
	timer    *time.Timer
	items    []T
	bytes    int
	maxItems int
	maxBytes int
}

// Start begins a wait for wait; expire runs from the timer goroutine and must take whatever
// lock its caller uses around the Hold.
func (h *Hold[T]) Start(wait time.Duration, expire func(), maxItems, maxBytes int) {
	h.active = true
	h.items = nil
	h.bytes = 0
	h.maxItems, h.maxBytes = maxItems, maxBytes
	h.timer = time.AfterFunc(wait, expire)
}

// Active reports whether the connection is still holding items.
func (h *Hold[T]) Active() bool { return h.active }

// Add queues item unless doing so would cross a bound.
func (h *Hold[T]) Add(item T, size int) bool {
	if !h.active {
		return false
	}
	if h.maxItems > 0 && len(h.items) >= h.maxItems {
		return false
	}
	if h.maxBytes > 0 && h.bytes+size > h.maxBytes {
		return false
	}
	h.items = append(h.items, item)
	h.bytes += size
	return true
}

// Release stops the wait and returns the held items in arrival order; later calls return nil.
func (h *Hold[T]) Release() []T {
	if h.timer != nil {
		h.timer.Stop()
		h.timer = nil
	}
	if !h.active {
		return nil
	}
	h.active = false
	items := h.items
	h.items = nil
	h.bytes = 0
	return items
}
