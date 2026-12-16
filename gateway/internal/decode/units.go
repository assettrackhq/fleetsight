package decode

const (
	// tenths is the scale of every JT/T 808 field told in tenths: speed, mileage, fuel, headway.
	tenths = 10
	// metresPerKm turns the metres Howen counts mileage in into the kilometres the platform reads.
	metresPerKm = 1000
	// secondsPerMinute buckets a moment by the minute it falls in.
	secondsPerMinute = 60
)
