package meter

import (
	"fmt"
	"sync/atomic"
	"testing"
	"time"
)

func fixedClock() time.Time {
	return time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
}

// BenchmarkMeterAdd measures a camera's counted read or write: one Add under a day that
// does not change, so the cost of formatting the day and locking is what is measured.
func BenchmarkMeterAdd(b *testing.B) {
	b.Run("single", func(b *testing.B) {
		m := Open("", fixedClock)
		b.ReportAllocs()
		b.ResetTimer()
		for i := 0; i < b.N; i++ {
			m.Add("8699951030000001", 1024)
		}
	})
	b.Run("parallel", func(b *testing.B) {
		m := Open("", fixedClock)
		var next atomic.Int64
		b.ReportAllocs()
		b.ResetTimer()
		b.RunParallel(func(pb *testing.PB) {
			ident := fmt.Sprintf("86999510300%05d", next.Add(1))
			for pb.Next() {
				m.Add(ident, 1024)
			}
		})
	})
}
