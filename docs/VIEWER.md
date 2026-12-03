# Live bot viewer

The optional viewer streams the world around the bot to a browser using [prismarine-viewer](https://github.com/PrismarineJS/prismarine-viewer). It is off by default and independent of the [JavaScript console](WEB_CONSOLE.md).

## Setup

1. From the project directory, run `pnpm install --frozen-lockfile` using the pinned pnpm version in `package.json`.
2. Add or update this entry inside the existing `plugins` object in `config.json`:

   ```json
   "viewer": {
     "enabled": true,
     "port": 3001,
     "firstPerson": true
   }
   ```

3. Run `pnpm start`. After the bot joins and spawns, open the viewer URL printed in the terminal on the same computer. The default is `http://127.0.0.1:3001`.

Set `firstPerson` to `false` for a third-person view. If the port is in use, pick another local port, or set `port` to `0` and use the newly printed URL. A viewer startup error is logged without disconnecting the bot. The listener closes on disconnect or shutdown and starts again for the next bot connection. Reload the viewer page after a reconnect if needed.

## Access and compatibility

The viewer listens only on IPv4 loopback (`127.0.0.1`). It has no sign-in and can show server terrain, entities, and the bot's location. Do not forward or publish the viewer port. It does not expose the JavaScript console or send movement or chat commands.

The viewer supports the Minecraft versions bundled with its pinned release. If the bot connects but the browser cannot render the world, compare the server's version with the [viewer project's supported versions](https://github.com/PrismarineJS/prismarine-viewer#supported-versions).

This repository uses a small pnpm dependency patch to bind the upstream listener to loopback, wait for shutdown before reconnecting, and avoid loading native rendering dependencies for browser use. Keep the patch and lockfile together when updating the dependency.
