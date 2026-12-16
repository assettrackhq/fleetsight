# Known limitations

1. Batches waiting in memory are lost on a crash: up to `FS_BATCH_MAX` items or
   `FS_BATCH_INTERVAL_MS` of data. The spool covers only batches the platform rejected.
2. Attachment requests run on a pool of 16 workers with a queue of 512; requests beyond that are
   logged and not sent.
3. Clip duration is reported as 0; attachments do not carry it.
4. Text to the cabin is sent byte for byte; firmware that expects GBK needs the caller to encode it.
5. The BSJ dialect has no confirmed codes yet; [`dialects/bsj.example.json`](../dialects/bsj.example.json)
   shows the format only.
6. Live video is TCP only, without audio; `FS_MEDIA_UDP_PORT` is sent as zero.
7. Live latency is that of HLS, about three seconds.
8. From the Streamax bus protocol only the `0x0200` additions are read; its own messages
   (`0x0B01`–`0x0B0D`) are not.
9. The Jimi layout and its HTTP upload response have not been checked against a live device.
10. Teltonika trackers connect over TCP only; a tracker set to UDP is not heard.
11. Howen recorders on the H-protocol send positions and alarms only: they take no commands and no
    video goes through the gateway.
12. A stopped gateway does not tell the platform its cameras went offline: they are still in their
    vehicles, and each reports online again when it reconnects.
