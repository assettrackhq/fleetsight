# The gateway image: one static binary plus ffmpeg, which is what turns a 1078 stream into a playlist.
# The protocol module comes from github.com/assettrackhq/jt808, pinned in go.mod.
# The compiler runs on the builder's own platform and cross-compiles: Go needs no emulator for
# arm64, so only the final stage, which only installs packages, runs under one.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
# The module files first: dependencies change far less often than code.
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /out/fleetsight-gateway ./cmd/fleetsight-gateway

FROM alpine:3.25
# ffmpeg makes the live playlist; tzdata is how a device clock in GMT+8 becomes a timestamp.
RUN apk add --no-cache ffmpeg tzdata ca-certificates && adduser -D -u 10001 gateway
COPY --from=build /out/fleetsight-gateway /usr/local/bin/fleetsight-gateway
# The media directory is a volume shared with the backend, which serves the bytes.
RUN mkdir -p /media/live && chown -R gateway /media
USER gateway
WORKDIR /media
ENV FS_MEDIA_DIR=/media FS_LIVE_DIR=/media/live FS_API_ADDR=0.0.0.0:8080
EXPOSE 8808 8809 8810 5027 8080 1078 8821
# The control API is behind a bearer token, health included — the probe carries the same
# token the process was given rather than the endpoint being opened up for it.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -q --header="Authorization: Bearer $FS_GATEWAY_TOKEN" -O- http://127.0.0.1:8080/healthz >/dev/null || exit 1
ENTRYPOINT ["fleetsight-gateway"]
