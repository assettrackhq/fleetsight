/// The request header a client names its browser's IANA zone in. The server reads it on the routes
/// marked `readerZone`, only while the organization has no zone of its own.
export const TIME_ZONE_HEADER = 'X-Time-Zone';
