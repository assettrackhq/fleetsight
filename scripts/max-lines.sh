#!/bin/sh
# A source file over this many lines has more than one job in it. The number is the whole
# rule, so it lives here and not in a config a formatter would also read. Tests are exempt:
# a test file is a list of cases, and cutting it in half buys no structure.
limit=350
git ls-files '*.ts' '*.tsx' | grep -v -e '\.test\.' -e '\.stories\.' | xargs wc -l |
	awk -v limit="$limit" '$2 != "total" && $1 > limit { printf "%s: %d lines, over %d\n", $2, $1, limit; over = 1 }
		END {
			if (over) {
				print ""
				print "Split the file into a folder beside it, one file per job, with an index.ts that"
				print "assembles what the file used to export. Under apps/server the callers then name"
				print "that file — ./writes/index.js — because NodeNext does not resolve a relative"
				print "import to a directory; apps/web resolves like a bundler and takes the folder."
				exit 1
			}
		}'
