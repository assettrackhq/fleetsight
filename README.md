<p align="center">
  <img src="docs/assets/cover.jpg" alt="FleetSight: a van with a dash camera beside the console, its unit list and a map of vans in Warsaw: self-hosted GPS tracking and live dash-cam video for your fleet" width="100%">
</p>

<p align="center">
  <a href="https://github.com/assettrackhq/fleetsight/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/assettrackhq/fleetsight/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="Licence AGPL-3.0-or-later" src="https://img.shields.io/badge/licence-AGPL--3.0--or--later-3077DC?labelColor=141414"></a>
  <img alt="Node 26 or newer" src="https://img.shields.io/badge/node-%E2%89%A5%2026-eeeeee?labelColor=141414">
  <img alt="Self-hosted, single tenant" src="https://img.shields.io/badge/self--hosted-single%20tenant-eeeeee?labelColor=141414">
  <a href="plugin/clients/README.md"><img alt="MCP, fifty-two tools" src="https://img.shields.io/badge/MCP-52%20tools-3cc96a?labelColor=141414"></a>
</p>

<p align="center">
  <a href="https://fleetsight.app/open-source/">Website</a> ·
  <a href="docs/04-deploy.md">Deploying</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/02-architecture.md">Architecture</a> ·
  <a href="plugin/clients/README.md">Agents</a> ·
  <a href="SECURITY.md">Security</a>
</p>

---

# FleetSight: self-hosted fleet tracking and dash-cam video for MDVR cameras

FleetSight is an open-source alternative to CMSv6: a self-hosted (AGPL-3.0) GPS tracking and video
telematics server for MDVR dashcams that speak JT/T 808, JT/T 1078 and T/JSATL12. One VM with 2 GB
of memory runs the camera gateway, Postgres and a web console with live video, alarm clips, trips,
reports and an MCP server of 52 tools. Cameras connect to it directly, with no vendor cloud in
between.

Sizing, hosts, install steps and what the open edition leaves out, on one page:
[fleetsight.app/open-source](https://fleetsight.app/open-source/).

<p align="center">
  <img src="docs/assets/screen-map.png" alt="The Monitoring screen: twelve demo units across Poland on the map, with the unit list beside it showing where each one is" width="100%">
</p>

## Questions

**Is there an open-source alternative to CMSv6?**
FleetSight takes the same JT/T 808 and JT/T 1078 cameras CMSv6 manages, on a Linux VM you run,
under the AGPL. You get the map, alarm clips, live video, SD-card footage and reports from one
Docker Compose install.

**Which dash cameras work with FleetSight?**
Any MDVR or AI dash cam that reports over JT/T 808 and streams over JT/T 1078; ADAS and DMS alarms
with attachments need T/JSATL12 (苏标). The gateway carries profiles for Streamax bus firmware and for
Jimi, for the fields the standard leaves open;
[`gateway/docs/limitations.md`](gateway/docs/limitations.md) lists what is known not to work yet.

**How big a server does a small fleet need?**
About 3.5 GB of disk per camera at the default 90-day retention and 2 GB of memory in total, so two
vans want 40 GB and ten want 100 GB. The VM needs a static public IPv4 address, because each camera
is given that address once, at fitting. [docs/04-deploy.md](docs/04-deploy.md) has the numbers and
the hosts that can run it.

**How do I install it?**
On a VM with a public IPv4 address and a domain pointed at it, run
`curl -fsSL https://get.fleetsight.app -o install.sh && sudo sh install.sh`. It installs Docker,
starts four containers and prints the address for the cameras and the owner password. The host
behind that URL is not up yet: until it is, use `deploy/compose.yaml` or
[build from source](docs/05-develop.md).

**Where is the video stored?**
On the install's own disk. A clip leaves it only as a signed-in download or a share link with a
password and an end date. Views, downloads and opened share links are written to the audit log.

**Who can see what?**
Three roles answer from one table of twenty-six actions: a viewer watches and reads and takes no copy,
an operator works the fleet, and only an owner hands out access. Two-step verification is a TOTP
secret per account. [docs/03-console.md](docs/03-console.md) has the details.

**Can an AI agent read and act on the fleet?**
Yes, over MCP, with fifty-two tools for units, events, trips, reports, footage and share links:
`/v1/mcp` with an API key, or `fleetsight mcp` over stdio. A key holds an explicit subset of its role's actions,
and cannot create keys, manage people or delete footage.

**Is it ready?**
Early: it runs against real cameras on a test install, and the host behind the one-line installer
is not up yet.

**What does it cost?**
Nothing to run it for your own vehicles. The AGPL asks for your changes only if you run a modified
copy where other people can reach it. A commercial licence is available for anyone who cannot take
the AGPL.

## The console

|                                                                                                                                                                                                             |                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| <img src="docs/assets/screen-incident.png" alt="An alarm open on the task board: a forward collision with its track on the map, the speed trace around the moment and the buttons to resolve or assign it"> | <img src="docs/assets/screen-unit.png" alt="One unit's day: its status now, distance and driving time, its position on the map and its trips and stops"> |
| <img src="docs/assets/screen-telemetry.png" alt="A unit's telemetry: the speed trace over the day and every position the camera sent, with satellites, signal, altitude and odometer">                      | <img src="docs/assets/screen-playback.png" alt="Playback on Monitoring: the day's events clustered on the map and a timeline per unit to scrub through"> |
| <img src="docs/assets/screen-dashboard.png" alt="A dashboard built from a template: distance, trips and driving time for the week, per day and per unit">                                                   | <img src="docs/assets/screen-templates.png" alt="Dashboard templates grouped into driving, safety and cameras, each ready to use">                       |
| <img src="docs/assets/screen-reports.png" alt="The trips report for the last seven days: every trip per unit with its start, end, distance, driving time and top speed">                                    | <img src="docs/assets/screen-units.png" alt="The units in settings: each camera's device ID, groups, channels, odometer, SD card state and data used">   |
| <img src="docs/assets/screen-audit.png" alt="The audit log: who viewed which clip, opened which event and changed which report">                                                                            |                                                                                                                                                          |

## Documentation

[docs/](docs/README.md) holds the scope, the architecture, the console and its roles, deployment,
building from source and agent access. [CONTRIBUTING.md](CONTRIBUTING.md) says what belongs here;
security problems go to the private report described in [SECURITY.md](SECURITY.md).

## Licence

AGPL-3.0-or-later — see [LICENSE](LICENSE), which is the FSF's text unchanged.
