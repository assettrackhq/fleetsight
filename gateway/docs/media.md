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
`FS_S3_BUCKET` set the same key becomes an object in S3-compatible storage. The server takes the
same `FS_S3_BUCKET`, `FS_S3_ENDPOINT`, `FS_S3_REGION` (default `eu-central-1`), `FS_S3_KEY` and
`FS_S3_SECRET` settings and uses the same path-style URL, so both name the same object; a bucket
without the endpoint, key or secret stops the server at start and names the missing variable.

Live video stays on disk: HLS playlists and segments remain under `FS_LIVE_DIR`, and the gateway's
`n9m-probe` captures stay under the media directory, whatever the bucket holds. The bucket can stay
private: cameras send to the gateway, which writes to the bucket directly, and the console,
downloads, share links and agent tools always read files through the server.

The access key needs permission to list the bucket, get, put and delete objects, and abort multipart
uploads. Listing is not optional: without it, a missing object answers `403 Access Denied` instead
of `404 NoSuchKey`, which the server reports as a storage failure rather than a missing file.

The S3 client is built in (SigV4, tested against botocore's signatures). Files smaller than one part
go as a single `PUT`; card windows go multipart in 8 MB parts, which is also the memory ceiling per
upload. A failed part is retried three times on 500, 503 and 429, never on 403, and a failed upload
is aborted so its parts are not billed. A `complete` that answers `200` with an `<Error>` body
counts as a failure.

To move an existing install from its local disk to a bucket, follow the switch procedure in
[object storage](../../docs/04-deploy.md#object-storage): it copies the media folder, stops the
services for the final `--delete` sync, then checks an old and a new clip before clearing the old
files from disk.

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
