# Local-network JavaScript console

Mineflayer Bot Framework v1.6.3 includes an opt-in browser console for trusted administrators. It provides a persistent JavaScript context similar to a developer console and supports expressions, statements, multiline input, promises, and top-level `await`.

The console is a built-in plugin named `web-console`. It is disabled by default because anyone who can use it has full control of the bot and can execute arbitrary JavaScript in the bot process.

## Enable it

In `config.json`:

```json
"web-console": {
  "enabled": true,
  "host": "0.0.0.0",
  "port": 3000,
  "token": null,
  "evaluationTimeoutMs": 5000,
  "maxBodyBytes": 65536
}
```

Restart the bot. Startup logs print a URL containing the console token in its fragment:

```text
http://localhost:3000/#generated-token
```

On the same computer, open that URL directly. From another device on the local network, replace `localhost` with the bot computer's LAN address, such as `192.168.1.25`, while keeping the port and token fragment.

When `token` is `null`, a cryptographically random temporary token is generated for that plugin session. Set a private token containing at least 16 bytes if you need a stable bookmarked address:

```json
"token": "replace-this-with-a-long-random-secret"
```

Do not reuse a Minecraft, Microsoft, email, or other account password.

## Available bindings

| Binding | Value |
| --- | --- |
| `bot` | The current Mineflayer bot instance. |
| `config` | The complete framework configuration. |
| `services` | A live property-based view of shared services, such as `services.tasks` and `services.actions`. |
| `framework` | Service and plugin inspection helpers: `getService`, `requireService`, `listServices`, `listPlugins`, and `describePlugin`, plus `config`. |
| `console` | `debug`, `log`, `info`, `warn`, and `error`; output is returned to the browser with the evaluation result. |

After startup, `services.webConsole` exposes the bound `host`, actual `port`, and token-free base `url`. This is especially useful when configuration uses port `0` to request an available ephemeral port.

Useful examples:

```js
bot.username
bot.entity.position
bot.inventory.items().map(item => [item.name, item.count])
framework.listServices()
services.tasks.list()
await bot.lookAt(bot.entity.position.offset(1, 0, 0))
bot.chat('Hello from the web console')
```

Assignments to `globalThis` persist between evaluations:

```js
globalThis.target = bot.nearestEntity(entity => entity.type === 'player')
target
```

Ordinary top-level `var`, `let`, and `const` declarations also persist when the submitted source does not require the top-level-`await` wrapper. Declarations submitted together with top-level `await` are scoped to that asynchronous evaluation.

## Security model

This console is an administrative remote-code-execution interface, not a sandbox.

- Keep the plugin disabled unless actively needed.
- Bind to `127.0.0.1` when access is needed only on the bot computer.
- Bind to `0.0.0.0` only on a trusted LAN.
- Use a host firewall to restrict port `3000` to the local network.
- Never port-forward the console or expose it directly to the internet.
- Keep the token private. API requests require it as a bearer token.
- Use a VPN or authenticated reverse proxy with TLS if access outside the LAN is unavoidable.

The browser page itself contains no token. The startup URL carries the token after `#`, which browsers do not send in HTTP requests; the page moves it into session storage and removes it from the address bar. API endpoints return no bot information until bearer authentication succeeds.

`evaluationTimeoutMs` stops synchronous runaway code and limits how long the server waits for a returned promise. Timing out an asynchronous operation cannot undo Mineflayer actions or other side effects that already started.

## Lifecycle and limitations

The HTTP server starts and stops with the plugin. Disconnect cleanup closes its listening socket and active connections before reconnection creates a new bot instance.

Evaluations are serialized so two browser requests do not mutate the console context simultaneously. Output from `console.*` during an awaited evaluation appears in the browser. Output scheduled after the evaluation finishes is written to the bot process log instead.

The interface intentionally does not turn Minecraft chat into a JavaScript transport. In-game chat has message-length, quoting, identity, and server-logging concerns that make it unsuitable for administrative code execution.
