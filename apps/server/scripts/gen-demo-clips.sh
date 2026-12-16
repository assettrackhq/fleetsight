#!/bin/sh
# The two placeholder clips behind demo alarms (src/demo/clips/): flat shapes and an on-screen
# label, twenty seconds at 640x360. Needs ffmpeg and rsvg-convert; drawtext is left out because
# common ffmpeg builds ship without it.
set -eu
out="$(dirname "$0")/../src/demo/clips"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

label() { # name, channel text, y of the badge
  cat >"$work/$1.svg" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">
<rect x="210" y="$3" width="220" height="44" rx="6" fill="#000" fill-opacity="0.45"/>
<text x="320" y="$(($3 + 31))" font-family="Helvetica, Arial, sans-serif" font-size="24" font-weight="700" fill="#fff" text-anchor="middle">DEMO FOOTAGE</text>
<text x="14" y="28" font-family="Helvetica, Arial, sans-serif" font-size="15" fill="#fff">$2</text>
</svg>
SVG
  rsvg-convert "$work/$1.svg" -o "$work/$1.png"
}

clip() { # name, background, shapes
  ffmpeg -loglevel error -y -f lavfi -i "color=c=$2:s=640x360:r=15:d=20" -i "$work/$1.png" \
    -filter_complex "[0]$3[b];[b][1]overlay=0:0" \
    -c:v libx264 -profile:v baseline -pix_fmt yuv420p -crf 30 -preset veryslow \
    -movflags +faststart "$out/$1.mp4"
}

label road 'CH1  ROAD' 48
label cabin 'CH2  CABIN' 196
clip road 0x3a3f47 "drawbox=x=0:y=0:w=640:h=150:color=0x8fa7c4:t=fill,drawbox=x=0:y=150:w=640:h=4:color=0x55606b:t=fill,drawbox=x=310:y='150+mod(t*260\,210)':w=8:h=40:color=0xe8e8e8:t=fill,drawbox=x=310:y='150+mod(t*260+105\,210)':w=8:h=40:color=0xe8e8e8:t=fill,drawbox=x=120:y=150:w=4:h=210:color=0xcfcfcf:t=fill,drawbox=x=516:y=150:w=4:h=210:color=0xcfcfcf:t=fill"
clip cabin 0x2e3238 "drawbox=x=60:y=40:w=200:h=120:color=0x6f8aa6:t=fill,drawbox=x=380:y=40:w=200:h=120:color=0x6f8aa6:t=fill,drawbox=x=250:y='200+6*sin(t*2)':w=140:h=160:color=0x4a4f57:t=fill,drawbox=x=285:y='130+6*sin(t*2)':w=70:h=70:color=0x5b6069:t=fill"
