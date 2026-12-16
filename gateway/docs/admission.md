# Who the gateway lets in

The device ports have to be reachable from any mobile network, so they are guarded by one
allowlist of device numbers (a JT/T 808 terminal number, a Teltonika IMEI, a Howen device number),
given directly or as a file:

```bash
FS_ALLOW_IDENTS=869951030000001,869951030000002
FS_ALLOW_FILE=/srv/fleetsight/cameras.txt   # one number per line, # starts a comment
```

The file is reread when it changes, so a new camera needs no restart. A file that cannot be read
keeps the previous list. An empty list accepts everyone and says so in the log at startup: use it
on a test bench only.

A camera not on the list is answered with `0x8100` result 3 ("no such terminal") before the socket
closes, so the installer sees the reason on the camera. A camera that reports without registering
is closed on its first message. A Teltonika tracker not on the list gets `0x00` to its IMEI, which
the protocol defines as a refusal; a Howen recorder has no refusal in its protocol, so its socket
is closed. Every refused number is listed at `GET /v1/knocking`, which is how the platform offers
a new device to be claimed.

Every camera-facing socket port sits behind the connection gate: `FS_MAX_CONNS`,
`FS_MAX_CONNS_PER_IP` and `FS_PREAUTH_TIMEOUT_SECONDS` apply to the 808, Teltonika, Howen, media
and FTP ports alike, and `FS_SESSION_IDLE_MINUTES` to the three protocol ports. On the media port a
connection is admitted when its first packet names a camera connected over 808; anything else is
read, dropped and closed at the pre-auth timeout, with no directory and no ffmpeg. On the FTP port
the login is what admits a session.

The Jimi upload port checks the device in `callbackBody` before it reads the file, so a file from a
number no list names never reaches the store. A camera that sends the file part first has it held
in a temporary file until `callbackBody` arrives; `FS_UPLOAD_SPOOLS` caps how many may be held at
once, and an upload past it is answered 503.
