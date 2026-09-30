'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { PluginManager } = require('../src/plugin-manager')
const { validatePlugin } = require('../src/plugin-validation')

function createLogger () {
  return {
    debug () {},
    log () {},
    info () {},
    warn () {},
    error () {}
  }
}

test('loads a plugin and removes tracked listeners during unload', async () => {
  const bot = new EventEmitter()
  const manager = new PluginManager({ bot, logger: createLogger() })
  let calls = 0
  let cleanedUp = false

  await manager.load({
    name: 'listener-test',
    setup (context) {
      context.on(bot, 'tick', () => { calls += 1 })
      context.addCleanup(() => { cleanedUp = true })
    }
  })

  bot.emit('tick')
  assert.equal(calls, 1)
  assert.equal(bot.listenerCount('tick'), 1)

  await manager.unload('listener-test')

  bot.emit('tick')
  assert.equal(calls, 1)
  assert.equal(bot.listenerCount('tick'), 0)
  assert.equal(cleanedUp, true)
})

test('shares services between plugins and removes them with their provider', async () => {
  const bot = new EventEmitter()
  const manager = new PluginManager({ bot, logger: createLogger() })
  const service = { answer: 42 }

  await manager.load({
    name: 'provider',
    setup (context) {
      context.provideService('example', service)
    }
  })

  await manager.load({
    name: 'consumer',
    setup (context) {
      assert.equal(context.requireService('example'), service)
    }
  })

  await manager.unload('provider')

  await assert.rejects(
    manager.load({
      name: 'late-consumer',
      setup (context) {
        context.requireService('example')
      }
    }),
    /Required service "example" is not available/
  )
})

test('skips plugins disabled in configuration', async () => {
  const bot = new EventEmitter()
  const manager = new PluginManager({
    bot,
    logger: createLogger(),
    config: {
      plugins: {
        disabled: { enabled: false }
      }
    }
  })
  let loaded = false

  const result = await manager.load({
    name: 'disabled',
    setup () {
      loaded = true
    }
  })

  assert.equal(result, false)
  assert.equal(loaded, false)
  assert.deepEqual(manager.list(), [])
})

test('supports plugins that require explicit opt-in', async () => {
  let loaded = false
  const plugin = {
    name: 'opt-in',
    enabledByDefault: false,
    setup () { loaded = true }
  }
  const disabledManager = new PluginManager({
    bot: new EventEmitter(),
    logger: createLogger()
  })

  assert.equal(await disabledManager.load(plugin), false)
  assert.equal(loaded, false)

  const enabledManager = new PluginManager({
    bot: new EventEmitter(),
    logger: createLogger(),
    config: { plugins: { 'opt-in': { enabled: true } } }
  })

  assert.equal(await enabledManager.load(plugin), true)
  assert.equal(loaded, true)
  await enabledManager.unloadAll()
})

test('shared validation rejects invalid lifecycle hooks', () => {
  assert.throws(
    () => validatePlugin({ name: 'bad-teardown', setup () {}, teardown: true }, 'test'),
    /teardown must be a function/
  )
})

test('shared validation rejects invalid default activation metadata', () => {
  assert.throws(
    () => validatePlugin({
      name: 'bad-default',
      enabledByDefault: 'no',
      setup () {}
    }, 'test'),
    /enabledByDefault must be a boolean/
  )
})

test('describes plugin-owned services without exposing service values', async () => {
  const manager = new PluginManager({ bot: new EventEmitter(), logger: createLogger() })

  await manager.load({
    name: 'provider',
    setup (context) { context.provideService('example', { secret: true }) }
  })

  assert.deepEqual(manager.describe('provider'), {
    name: 'provider',
    source: 'inline',
    status: 'loaded',
    services: ['example']
  })
  assert.deepEqual(manager.listServices(), [{ name: 'example', owner: 'provider' }])

  await manager.unloadAll()
})

test('disconnect during async setup waits for and cleans late resources exactly once', async () => {
  const bot = new EventEmitter()
  const manager = new PluginManager({ bot, logger: createLogger() })
  let finishSetup
  const gate = new Promise(resolve => { finishSetup = resolve })
  const calls = []
  const loading = manager.load({
    name: 'delayed',
    async setup (context) {
      await gate
      context.on(bot, 'tick', () => {})
      context.provideService('late', {})
      context.addCleanup(() => calls.push('cleanup'))
      return () => calls.push('returned cleanup')
    },
    teardown () { calls.push('teardown') }
  })

  const firstUnload = manager.unloadAll()
  const secondUnload = manager.unloadAll()
  await assert.rejects(manager.load({ name: 'new', setup () {} }), /disposed/)
  assert.deepEqual(calls, [])
  finishSetup()
  await Promise.all([loading, firstUnload, secondUnload])

  assert.deepEqual(calls, ['teardown', 'returned cleanup', 'cleanup'])
  assert.equal(bot.listenerCount('tick'), 0)
  assert.deepEqual(manager.listServices(), [])
  assert.deepEqual(manager.list(), [])
})

test('unloading a plugin whose pending setup fails does not repeat cleanup', async () => {
  const manager = new PluginManager({ bot: new EventEmitter(), logger: createLogger() })
  let failSetup
  const gate = new Promise((resolve, reject) => { failSetup = reject })
  let cleanups = 0
  const loading = manager.load({
    name: 'failing',
    async setup (context) {
      context.addCleanup(() => { cleanups += 1 })
      await gate
    },
    teardown () { assert.fail('Failed setup must not run teardown') }
  })
  const failed = assert.rejects(loading, /setup failure/)
  const unloading = manager.unloadAll()
  failSetup(new Error('setup failure'))
  await Promise.all([failed, unloading])
  assert.equal(cleanups, 1)
  assert.deepEqual(manager.list(), [])
})

test('concurrent unload calls await the same teardown', async () => {
  const manager = new PluginManager({ bot: new EventEmitter(), logger: createLogger() })
  let finishTeardown
  const gate = new Promise(resolve => { finishTeardown = resolve })
  let calls = 0
  await manager.load({ name: 'slow', setup () {}, async teardown () { calls += 1; await gate } })
  const first = manager.unload('slow')
  const second = manager.unload('slow')
  finishTeardown()
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(calls, 1)
})
