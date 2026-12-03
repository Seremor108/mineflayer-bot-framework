'use strict'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 3001

function loadViewer () {
  const startViewer = require('prismarine-viewer/lib/mineflayer')
  if (startViewer.supportsListenHost !== true) {
    throw new Error('The loopback patch for prismarine-viewer is missing; run pnpm install --frozen-lockfile.')
  }
  return startViewer
}

function createViewerPlugin (load = loadViewer) {
  return {
    name: 'viewer',
    enabledByDefault: false,
    setup (context) {
      const { bot, pluginConfig, logger } = context
      if (pluginConfig.enabled !== true) return

      const { port = DEFAULT_PORT, firstPerson = true } = pluginConfig
      if (!Number.isInteger(port) || port < 0 || port > 65535 || typeof firstPerson !== 'boolean') {
        logger.warn('Viewer disabled: expected a port from 0 to 65535 and a boolean firstPerson.')
        return
      }

      let starting
      let viewer
      function start () {
        if (starting) return
        starting = new Promise((resolve) => {
          try {
            if (bot.viewer) throw new Error('The bot already has a viewer.')
            const create = load()
            const server = create(bot, { host: HOST, port, firstPerson })
            viewer = bot.viewer
            server.on('error', (error) => {
              logger.warn(`Viewer unavailable: ${error.message}`)
              resolve()
            })
            server.once('listening', () => {
              logger.info(`Viewer: http://${HOST}:${server.address().port}`)
              resolve()
            })
          } catch (error) {
            logger.warn(`Viewer unavailable: ${error.message}`)
            resolve()
          }
        })
      }

      context.addCleanup(async () => {
        await starting
        if (!viewer) return
        try {
          await new Promise((resolve, reject) => {
            viewer.close((error) => {
              if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error)
              else resolve()
            })
          })
        } finally {
          if (bot.viewer === viewer) delete bot.viewer
        }
      })

      if (bot.entity?.position && bot.world) start()
      else context.once(bot, 'spawn', start)
    }
  }
}

module.exports = createViewerPlugin()
module.exports.createViewerPlugin = createViewerPlugin
