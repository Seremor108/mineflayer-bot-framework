'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter, once } = require('node:events')
const { createServer } = require('node:net')
const { get } = require('node:http')
const { createRequire } = require('node:module')
const { Vec3 } = require('vec3')
const { PluginManager } = require('../src/plugin-manager')
const viewerPlugin = require('../src/plugins/viewer')
const { createViewerPlugin } = viewerPlugin

function fixture (settings) {
  const bot = new EventEmitter()
  const notices = []
  const logger = {
    log () {},
    info (...args) { notices.push(args.join(' ')) },
    warn (...args) { notices.push(args.join(' ')) }
  }
  const config = { plugins: settings === undefined ? {} : { viewer: settings } }
  return { bot, manager: new PluginManager({ bot, config, logger }), notices }
}

function stubViewer (calls) {
  return (bot, options) => {
    calls.push(options)
    const server = new EventEmitter()
    server.address = () => ({ port: options.port })
    bot.viewer = { close (callback) { calls.push('close'); callback() } }
    queueMicrotask(() => server.emit('listening'))
    return server
  }
}

test('the viewer is disabled by default and does not load its dependency', async () => {
  const { bot, manager } = fixture()
  const calls = []
  const plugin = createViewerPlugin(() => { calls.push('require'); return stubViewer(calls) })
  assert.equal(await manager.load(plugin), false)
  bot.emit('spawn')
  assert.deepEqual(calls, [])
})

test('the viewer starts only once at spawn, defaults to first person and closes on unload', async () => {
  const { bot, manager, notices } = fixture({ enabled: true })
  const calls = []
  await manager.load(createViewerPlugin(() => stubViewer(calls)))
  assert.deepEqual(calls, [])
  bot.emit('spawn')
  bot.emit('spawn')
  await manager.unloadAll()
  assert.deepEqual(calls, [{ host: '127.0.0.1', port: 3001, firstPerson: true }, 'close'])
  assert.match(notices.join('\n'), /http:\/\/127\.0\.0\.1:3001/)
  assert.equal(bot.viewer, undefined)
})

test('the viewer supports a custom port and view mode when the bot has already spawned', async () => {
  const { bot, manager } = fixture({ enabled: true, port: 4100, firstPerson: false })
  const calls = []
  bot.entity = { position: {} }
  bot.world = {}
  await manager.load(createViewerPlugin(() => stubViewer(calls)))
  await manager.unloadAll()
  assert.deepEqual(calls, [{ host: '127.0.0.1', port: 4100, firstPerson: false }, 'close'])
})

test('disconnect before spawn removes the pending viewer listener', async () => {
  const { bot, manager } = fixture({ enabled: true })
  const calls = []
  await manager.load(createViewerPlugin(() => stubViewer(calls)))
  assert.equal(bot.listenerCount('spawn'), 1)
  await manager.unloadAll()
  assert.equal(bot.listenerCount('spawn'), 0)
  bot.emit('spawn')
  assert.deepEqual(calls, [])
})

test('invalid settings and load errors leave the bot running without a viewer', async () => {
  const invalid = fixture({ enabled: true, port: '3001' })
  let loaded = false
  await invalid.manager.load(createViewerPlugin(() => { loaded = true }))
  invalid.bot.emit('spawn')
  await invalid.manager.unloadAll()
  assert.equal(loaded, false)
  assert.match(invalid.notices.join('\n'), /Viewer disabled/)

  const missing = fixture({ enabled: true })
  await missing.manager.load(createViewerPlugin(() => { throw new Error('missing viewer') }))
  assert.doesNotThrow(() => missing.bot.emit('spawn'))
  await missing.manager.unloadAll()
  assert.match(missing.notices.join('\n'), /Viewer unavailable: missing viewer/)
})

test('the real viewer serves the page and first-person position on loopback and releases its port', { timeout: 4000 }, async (t) => {
  const { bot, manager } = fixture({ enabled: true, port: 0 })
  const viewerPath = require.resolve('prismarine-viewer/lib/mineflayer')
  const start = require(viewerPath)
  const { io } = createRequire(viewerPath)('socket.io-client')
  bot.username = 'ViewerTest'
  bot.version = '1.20.4'
  let server
  await manager.load(createViewerPlugin(() => (...args) => { server = start(...args); return server }))
  t.after(() => manager.unloadAll())
  bot.emit('spawn')
  await once(server, 'listening')
  const { address, port } = server.address()
  assert.equal(address, '127.0.0.1')
  const status = await new Promise((resolve, reject) => {
    get({ host: address, port, path: '/' }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject)
  })
  assert.equal(status, 200)

  bot.world = { async getColumnAt () { return null } }
  bot.entity = { position: new Vec3(6, 70, 8), yaw: 1, pitch: 0.5 }
  bot.entities = { 0: bot.entity }
  const client = io(`http://${address}:${port}`, { transports: ['websocket'], reconnection: false })
  t.after(() => client.close())
  const [version] = await once(client, 'version')
  assert.equal(version, bot.version)
  const position = once(client, 'position')
  bot.emit('move')
  assert.deepEqual((await position)[0], { pos: { x: 6, y: 70, z: 8 }, yaw: 1, pitch: 0.5, addMesh: true })

  await manager.unloadAll()
  assert.equal(bot.listenerCount('move'), 0)
  assert.equal(bot.listenerCount('chunkColumnLoad'), 0)

  const reconnect = fixture({ enabled: true, port })
  t.after(() => reconnect.manager.unloadAll())
  await reconnect.manager.load(createViewerPlugin(() => (...args) => { server = start(...args); return server }))
  reconnect.bot.emit('spawn')
  await once(server, 'listening')
  assert.equal(server.address().port, port)
})

test('a busy viewer port produces a warning without throwing or stopping the bot', async (t) => {
  const occupied = createServer().listen(0, '127.0.0.1')
  await once(occupied, 'listening')
  t.after(() => new Promise(resolve => occupied.close(resolve)))
  const { bot, manager, notices } = fixture({ enabled: true, port: occupied.address().port })
  t.after(() => manager.unloadAll())
  await manager.load(viewerPlugin)
  bot.emit('spawn')
  await manager.unloadAll()
  assert.match(notices.join('\n'), /Viewer unavailable:.*EADDRINUSE/)
})
