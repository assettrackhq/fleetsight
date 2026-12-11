---

## description: Turn a plain-language fleet question into one report call, then answer with its table and totals.

The question is $ARGUMENTS. Turn it into a single `run_report` call.

If a saved report already asks it — `list_saved_reports`; Trips, Utilisation and Camera health are there from the start — run it by `reportId` with `from` and `to` covering the window the question names, and `unitIds` or `groupIds` when it names units. "przebieg pojazdów za ostatni tydzień" is the Utilisation report over the last seven days.

Otherwise build a spec: read `describe_schema` first, pick the `source` whose fields the question names, and write the spec — `filter`, `groupBy`, `metrics`, `columns`, `sort`, `totals` — only from fields that answer listed, and send it with `from` and `to`. Never guess a field; a refused call names only the field it refused, so the schema read is the cheaper order.

Answer with the report's table, then a totals line, and say the window it covered. One call, then the answer.
