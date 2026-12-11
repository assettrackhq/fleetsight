#!/bin/bash
# Generates the mockup photos with Codex image generation, one at a time, skipping files that exist.
# Usage: generate.sh [name ...]   (no names = every row of prompts.tsv)
cd "$(dirname "$0")"
want=" $* "
total=$(wc -l < prompts.tsv | tr -d ' '); n=0
while IFS=$'\t' read -r name subject; do
  n=$((n+1))
  [ "$#" -gt 0 ] && [[ "$want" != *" $name "* ]] && continue
  [ -s "$name.png" ] && { echo "$n/$total $name exists"; continue; }
  for try in 1 2 3 4; do
    echo "$n/$total $name (try $try)"
    codex exec --skip-git-repo-check -s workspace-write -C . \
      "Use your image generation tool to create ONE photorealistic image, landscape 16:9, and save it in the current directory as $name.png. Subject: $subject. It must look like a real camera frame, not an illustration. No text, no timestamp, no on-screen overlay, no watermark, no logos, no readable licence plates. After saving, reply only with the file name." \
      </dev/null > "log-$name.txt" 2>&1
    [ -s "$name.png" ] && { echo "$n/$total $name done"; break; }
    if grep -q "usage limit" "log-$name.txt"; then echo "usage limit, waiting 15 min"; sleep 900; else sleep $((try*30)); fi
  done
done < prompts.tsv
