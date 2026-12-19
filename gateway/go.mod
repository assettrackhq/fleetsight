module github.com/assettrackhq/fleetsight/gateway

go 1.27.0

require (
	github.com/assettrackhq/howen v0.3.0
	github.com/assettrackhq/jt808 v0.4.2
	github.com/assettrackhq/n9m v0.0.0
	github.com/assettrackhq/teltonika v0.1.0
)

// shortcut: local replace until n9m adplus2-decoders is published, then pin the tag
replace github.com/assettrackhq/n9m => /Users/sergeygoes/Documents/dev/400_apps/n9m
