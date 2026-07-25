'use strict'

const { startWebConsole } = require('../web-console')

module.exports = {
  name: 'web-console',
  enabledByDefault: false,

  async setup (context) {
    const webConsole = await startWebConsole({
      bot: context.bot,
      pluginConfig: context.pluginConfig,
      config: context.config,
      logger: context.logger,
      getService: context.getService,
      requireService: context.requireService,
      listServices: context.listServices,
      listPlugins: context.listPlugins,
      describePlugin: context.describePlugin
    })

    context.provideService('webConsole', Object.freeze({
      host: webConsole.host,
      port: webConsole.port,
      url: webConsole.url
    }))
    context.addCleanup(() => webConsole.close())
  }
}
