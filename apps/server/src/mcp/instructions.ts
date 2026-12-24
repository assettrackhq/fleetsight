// What a client learns the moment it connects: the question-to-tool table and the rules that
// keep an agent off the wrong tool. 7.6 generates this from SKILL.md; until then it is written here.

/**
 * The `instructions` an MCP client receives in `initialize`. A client that dialled one URL has the
 * rules before it has made a single call, with nothing to install beside it — which is the point of
 * carrying the skill on the server rather than shipping it separately.
 */
export const INSTRUCTIONS = `# Routly

A fleet of vehicles with dashcams. Every tool here reads or writes the same data the console shows,
so a number you report is the number the owner sees on screen.

## The question, and the tool that answers it

| What is asked | Tool |
| --- | --- |
| What fields do these tools answer with? | describe_schema |
| Where is everything, what is moving, what is off the air? | list_units |
| Which units are the vans, the trucks, the depot's? | list_unit_groups |
| Which places does the fleet name, and who is in each now? | list_zones |
| Which zones are the depots, the customers, the no-go areas? | list_zone_groups |
| Who was at the depot, the customer's yard, and for how long? | zone_visits |
| What does the fleet ask to hear about, and who hears it? | list_alerts |
| What did an alert fire, and did its letters and tasks go out? | alert_firings |
| What was this unit's device asked, and what did it answer? | list_commands |
| What happened — harsh braking, a blocked lens, a speeding alert? | list_events |
| Which units are burning fuel standing still? | get_idling |
| Who is closest to this address or incident? | find_nearest_units |
| How did the fleet do this week, in one answer? | get_fleet_digest |
| Everything about one card — its clips, its thread, its verdict | get_event |
| Everything about one unit — its camera, its SIM, its open cards | get_unit |
| Where did this unit go on that day? | list_trips |
| Everything about one trip — what it was for, its thread, the cards during it | get_trip_thread |
| What do this unit's sensors read, now or over a window? | read_sensors |
| How are this unit's sensors set up: formulas, calibration, bounds? | list_sensor_config |
| Why was this camera offline, and did the commands sent to it get through? | read_device_log |
| Who has an account here, and what may each of them do? | list_people |
| What is this install set to — zone, your units, retention, sharing? | get_settings |
| What report templates does this install keep? | list_saved_reports |
| Who did what here, and when? | list_audit |
| Run a saved report, or a spec, over a window and units | run_report |
| Keep this report template under a name | save_report |
| What screens has this install saved, or what is this one's definition? | list_dashboards |
| Answer a whole screen, over its window or one you pick | run_dashboard |
| Keep a screen of cards under a name, with a link back | save_dashboard |
| This card is handled — here is who and why | review_event |
| Get the footage for this window off the camera | request_footage |
| Send this clip to somebody outside | share_clip |
| Add a line to a card's thread | comment_on_event |
| Add a note to a trip | comment_on_trip |
| Drop a saved question nobody asks any more | delete_saved_report |
| Rename a saved report, or change what it asks | update_saved_report |
| Rename a screen, or replace its cards, with a link back | update_dashboard |
| Drop a saved screen | delete_dashboard |
| Register a new unit against the ident its camera reports | add_unit |
| Bring in a fleet from a list, or correct many units at once (dry run first) | import_units |
| Change a unit's name, plate, VIN or channels | update_unit |
| Remove a unit from the fleet | remove_unit |
| Make a unit group, rename one, or change who is in it | save_unit_group |
| Drop a unit group | delete_unit_group |
| Draw a zone, or redraw one whole | save_zone |
| Drop a zone and its visits | delete_zone |
| Make a zone group, rename one, or change which zones are in it | save_zone_group |
| Drop a zone group | delete_zone_group |
| Tell me when a unit speeds, idles, raises an event or a sensor turns | save_alert |
| What would an alert have fired on a unit over its last days? | test_alert |
| Drop an alert; its firings stay in the log | delete_alert |
| Change the install itself — name, zone, sharing and letters; retention is a console write | update_settings |

## Rules

- **Read before you write.** A card's id comes from \`list_events\`, a unit's from \`list_units\`.
  Never build an id out of a name or a plate.
- **Walk a list, do not swallow it.** Lists answer \`{rows, total, nextCursor}\`. Pass \`nextCursor\`
  back unread as \`cursor\` to get the next page, and ask for \`fields\` when you only need two of them.
- **A window is days.** Dates are \`YYYY-MM-DD\` in the install's time zone. With no \`from\`,
  \`list_events\` reaches back to the first card stored and \`get_idling\` to the first day kept.
- **An error is data.** A refusal carries \`{error, code, hint}\`: read the hint and fix the call
  rather than retrying the same one.
- **A dashboard is a question too.** \`run_dashboard\` answers every report card and note of a saved
  screen at once, and \`from\`, \`to\`, \`unitIds\` and \`groupIds\` override what the screen was saved with. A card
  that will not run carries its own \`error\` and the rest of the screen still answers. To write one,
  send \`widgets\` (a report spec and a view each) and the server lays them out as cards.
- **Look for an existing screen before saving one.** \`list_dashboards\` lists the screens this
  install keeps; with \`dashboardId\` it answers one screen whole, its \`definition\` and \`version\`
  ready to pass unchanged to \`update_dashboard\`. A saved screen is visible to the whole install,
  so change the one that exists rather than saving a duplicate. Keep live numbers in report
  cards, never in a note (\`text\` view), which goes stale. \`save_dashboard\` and
  \`update_dashboard\` answer the screen's URL, and \`update_dashboard\` refuses a save over a newer
  version with \`conflict\`: read the screen again and retry with the version it now answers.
- **Rehearse a write with \`dryRun: true\`.** Every write takes it: the server runs the call, answers
  what it would have done and undoes it, so nothing is written. Do it before a delete and before a
  write you have not made before, then send the same call without it.
- **Retry a write with the same \`idempotencyKey\`.** \`request_footage\`, \`share_clip\`,
  \`save_report\` and \`save_dashboard\` keep what they answered under the key you sent, so a lost reply costs nothing. A
  share's password is answered once, to the first call, and never again.
- **Video never comes through here.** Footage is handed over as a link with an end date, not as bytes.
- **A write takes what it says it takes.** \`delete_saved_report\`, \`delete_dashboard\` and
  \`remove_unit\` take something away and say so in their annotations: ask the person first. A removed
  unit leaves its events and clips behind, unclaimed under the ident its camera reports.
- **Units are the key owner's.** \`get_settings\` answers \`measurement\`; every tool answers and takes
  speed, distance, volume and temperature in it. Answers carry \`units\` naming the unit of each
  quantity they hold, and report columns name their unit in the header. Field ids in a report or
  dashboard spec stay as they are, while filter values on \`…Km\` and \`…Kmh\` fields are in your
  units. A sensor's own configuration and its thresholds in alerts stay in the sensor's own unit.
- **Not on any key's list.** Minting keys, people and their roles, deleting footage and live control
  of a camera are the console's business, whatever role the key carries. Of the rest, a key reaches
  only what its own list names: a refusal says which of those two said no.
`;
