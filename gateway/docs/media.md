# Video and files

## Windows from the card

`0x9206` tells the camera to upload part of its recording over FTP. The gateway runs the FTP
receiver itself.

1. The platform calls `POST /v1/devices/{ident}/sd/upload` with a `requestId`, the window, the
   channel and the stream. Unless the platform names another server, the gateway sends its own
   receiver address and puts the `requestId` in the path, so the camera uploads into
   `/<requestId>/`.
2. The command does not wait for `0x1206`, which arrives minutes later when the upload ends. Its
   answer confirms the order and carries the serial number `0x1206` is matched by.
3. The start of the upload is published as `Media` with status `uploading`, the end as `ready` with
   the real size. The `requestId` travels with it, so the platform can match the file even after a
   gateway restart.
4. `0x1206` is sent to the platform as its own batch line (`uploads`), so a camera's refusal does
   not leave the request waiting for a timeout.

The upload takes the substream unless the platform asks for the main one, and video unless it asks
for audio. `"when": "now"` (the default) lets the camera upload over any network; `"wifi"` holds the
upload until it reaches WiFi or a wired network, so no mobile data is spent.

## Storage

Files are stored under `<ident>/<date>/<name>`, so a retention rule deletes whole days. With
`FS_S3_BUCKET` set the same key becomes an object in S3-compatible storage and the gateway's disk
holds nothing that matters.

The S3 client is built in (SigV4, tested against botocore's signatures). Files smaller than one part
go as a single `PUT`; card windows go multipart in 8 MB parts, which is also the memory ceiling per
upload. A failed part is retried three times on 500, 503 and 429, never on 403, and a failed upload
is aborted so its parts are not billed. A `complete` that answers `200` with an `<Error>` body
counts as a failure.

## Recording a live session

`POST /v1/devices/{ident}/record` starts and stops recording what the camera is already streaming;
nothing is sent to the camera. A second ffmpeg writes the same frames into one fragmented MP4
(`+frag_keyframe+empty_moov`) starting at the nearest keyframe. If the camera hangs up mid-recording,
the file is still closed and stored.

## Live video

After `0x9101` the camera opens a separate TCP connection to the media port and streams JT/T 1078
packets one way. Frames are reassembled from subpackages and piped into **ffmpeg with `-c:v copy`**,
which cuts them into one-second HLS segments under `FS_LIVE_DIR/<ident>/<channel>/index.m3u8`.
Video is never re-encoded; one channel costs about 17 MB and no measurable CPU.

- The stream starts at a keyframe; until one arrives the segmenter is not started.
- Audio is dropped: camera codecs (G.711A, ADPCM, G.726) would need transcoding.
- The 1078 header carries the last twelve digits of the device number, so two devices sharing them
  cannot be told apart; the gateway logs an error when that happens.
- The codec comes from the packet's payload type (98 H.264, 99 H.265). Other payloads are rejected
  with a log line. H.265 is passed through as is and plays in Safari, not in Chrome.
- Segments are timed by arrival (`-use_wallclock_as_timestamps`), since some cameras send a frozen
  timestamp.
- A second connection on a channel that is already streaming is ignored.
