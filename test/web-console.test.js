'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  createWebConsoleEvaluator,
  normalizeSettings,
  startWebConsole
} = require('../src/web-console')

function createLogger () {
  const entries = []
  return {
    entries,
    debug: (...values) => entries.push(['debug', ...values]),
    log: (...values) => entries.push(['log', ...values]),
    info: (...values) => entries.push(['info', ...values]),
    warn: (...values) => entries.push(['warn', ...values]),
    error: (...values) => entries.push(['error', ...values])
  }
}

test('evaluates JavaScript in a persistent context with live framework bindings', async () => {
  const services = new Map([['tasks', { answer: 41 }]])
  const config = { rootSetting: true }
  const framework = Object.freeze({
    config,
    getService: name => services.get(name),
    listServices: () => [...services.keys()].map(name => ({ name, owner: 'test' }))
  })
  const evaluator = createWebConsoleEvaluator({
    bot: { username: 'TestBot' },
    config,
    framework,
    getService: name => services.get(name),
    listServices: framework.listServices,
    logger: createLogger(),
    timeoutMs: 100
  })

  const username = await evaluator.evaluate('bot.username')
  assert.equal(username.ok, true)
  assert.equal(username.result, "'TestBot'")
  assert.deepEqual(username.logs, [])
  assert.equal(Number.isInteger(username.durationMs), true)

  const assigned = await evaluator.evaluate('globalThis.saved = services.tasks.answer')
  assert.equal(assigned.ok, true)
  assert.equal(assigned.result, '41')

  services.set('tasks', { answer: 42 })
  const persistent = await evaluator.evaluate('[saved, services.tasks.answer, framework.config.rootSetting]')
  assert.equal(persistent.ok, true)
  assert.equal(persistent.result, '[ 41, 42, true ]')
})

test('supports top-level await and captures console output', async () => {
  const evaluator = createWebConsoleEvaluator({
    bot: {},
    logger: createLogger(),
    timeoutMs: 100
  })

  const response = await evaluator.evaluate('console.log("working"); await Promise.resolve(7)')

  assert.equal(response.ok, true)
  assert.equal(response.result, 'undefined')
  assert.deepEqual(response.logs, [{ level: 'log', text: "'working'" }])

  const expression = await evaluator.evaluate('await Promise.resolve({ value: 8 })')
  assert.equal(expression.ok, true)
  assert.equal(expression.result, '{ value: 8 }')
})

test('reports thrown errors and interrupts synchronous runaway code', async () => {
  const evaluator = createWebConsoleEvaluator({
    bot: {},
    logger: createLogger(),
    timeoutMs: 25
  })

  const thrown = await evaluator.evaluate('throw new Error("broken")')
  assert.equal(thrown.ok, false)
  assert.match(thrown.error, /broken/)

  const timedOut = await evaluator.evaluate('while (true) {}')
  assert.equal(timedOut.ok, false)
  assert.match(timedOut.error, /timed out/i)

  const asynchronousTimeout = await evaluator.evaluate('new Promise(() => {})')
  assert.equal(asynchronousTimeout.ok, false)
  assert.match(asynchronousTimeout.error, /asynchronous evaluation exceeded 25 ms/i)
})

test('serves the browser console and requires bearer authentication for APIs', async t => {
  const logger = createLogger()
  const token = 'test-console-token-1234'
  const webConsole = await startWebConsole({
    bot: { username: 'TestBot' },
    pluginConfig: {
      host: '127.0.0.1',
      port: 0,
      token,
      evaluationTimeoutMs: 100,
      maxBodyBytes: 1024
    },
    config: { commandPrefix: '!' },
    logger,
    listServices: () => [{ name: 'tasks', owner: 'tasks' }],
    listPlugins: () => [{ name: 'tasks', status: 'loaded' }]
  })
  t.after(() => webConsole.close())

  const page = await fetch(webConsole.url)
  assert.equal(page.status, 200)
  assert.match(await page.text(), /Mineflayer Web Console/)

  const unauthorized = await fetch(`${webConsole.url}api/context`)
  assert.equal(unauthorized.status, 401)

  const headers = { authorization: `Bearer ${token}` }
  const context = await fetch(`${webConsole.url}api/context`, { headers })
  assert.equal(context.status, 200)
  assert.deepEqual(await context.json(), {
    bot: 'TestBot',
    bindings: ['bot', 'config', 'services', 'framework', 'console'],
    services: [{ name: 'tasks', owner: 'tasks' }],
    plugins: [{ name: 'tasks', status: 'loaded' }]
  })

  const evaluation = await fetch(`${webConsole.url}api/evaluate`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'config.commandPrefix + bot.username' })
  })
  assert.equal(evaluation.status, 200)
  assert.equal((await evaluation.json()).result, "'!TestBot'")

  const malformed = await fetch(`${webConsole.url}api/evaluate`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: '{'
  })
  assert.equal(malformed.status, 400)

  const oversized = await fetch(`${webConsole.url}api/evaluate`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ code: 'x'.repeat(2048) })
  })
  assert.equal(oversized.status, 413)
  assert.equal(logger.entries.some(entry => String(entry[1]).includes(token)), true)
})

test('validates web console network and authentication settings', () => {
  assert.deepEqual(normalizeSettings({}), {
    host: '127.0.0.1',
    port: 3000,
    evaluationTimeoutMs: 5000,
    maxBodyBytes: 65536,
    token: ''
  })

  assert.throws(
    () => normalizeSettings({ token: 'too-short' }),
    /at least 16 bytes/
  )
  assert.throws(
    () => normalizeSettings({ port: 70000 }),
    /port must be an integer/
  )
})

test('a runtime SyntaxError does not retry code that already caused side effects', async () => {
  let calls = 0
  const evaluator = createWebConsoleEvaluator({
    bot: { fail () { calls += 1; throw new SyntaxError('host failure') } },
    logger: createLogger()
  })
  const response = await evaluator.evaluate('bot.fail(); // await')
  assert.equal(response.ok, false)
  assert.match(response.error, /host failure/)
  assert.equal(calls, 1)
})
