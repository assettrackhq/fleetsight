# Documentation

The documents below are the whole written record of this product: what it is, how it is built,
how it is put on a box and how an agent reaches it.

| Document                                 | What it holds                                                                   |
| ---------------------------------------- | ------------------------------------------------------------------------------- |
| [01-scope.md](01-scope.md)               | What the product does, and what was deliberately left out                       |
| [02-architecture.md](02-architecture.md) | How the server is laid out: the engine, the domain, drivers and tachograph, MCP |
| [03-console.md](03-console.md)           | The screens, the device protocols, the roles and what an API key may do         |
| [04-deploy.md](04-deploy.md)             | Putting it on a box: sizing, Compose, the ports, the reverse proxy, backup      |
| [05-develop.md](05-develop.md)           | Building from source, the repository layout, the images                         |
| [performance.md](performance.md)         | The repeatable load: the command, the dataset and the baseline numbers          |
| [06-agent-access.md](06-agent-access.md) | How an agent authenticates, and why keys with an action set rather than OAuth   |
| [devices.md](devices.md)                 | What each camera and tracker protocol maps, and how a device is added           |
| [agents/](agents/README.md)              | How the agent surface works: calls, writes, dry runs, the CLI, attribution      |

Everything an agent needs — the MCP tools, the skill, the slash commands and the per-client
snippets — lives in [`../plugin/`](../plugin/README.md), not here.

[`assets/`](assets) holds the README cover, the logo and the screens.
