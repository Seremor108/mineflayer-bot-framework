'use strict'

const crypto = require('node:crypto')
const http = require('node:http')
const util = require('node:util')
const vm = require('node:vm')
const { WEB_CONSOLE_PAGE } = require('./web-console-page')

const DEFAULT_HOST = '127.0.0.1'
const DEFAULT_PORT = 3000
const DEFAULT_EVALUATION_TIMEOUT_MS = 5000
const DEFAULT_MAX_BODY_BYTES = 64 * 1024

async function startWebConsole ({
  bot,
  pluginConfig = {},
  config = {},
  logger = console,
  getService = () => undefined,
  requireService = name => {
    const service = getService(name)
    if (service === undefined) throw new Error(`Required service "${name}" is not available.`)
    return service
  },
  listServices = () => [],
  listPlugins = () => [],
  describePlugin = () => null,
  httpModule = http,
  randomBytes = crypto.randomBytes
}) {
  if (!bot) throw new Error('The web console requires a bot instance.')

  const settings = normalizeSettings(pluginConfig)
  const generatedToken = !settings.token
  const token = settings.token || randomBytes(24).toString('base64url')
  const framework = Object.freeze({
    config,
    getService,
    requireService,
    listServices,
    listPlugins,
    describePlugin
  })
  const evaluator = createWebConsoleEvaluator({
    bot,
    config,
    framework,
    getService,
    listServices,
    logger,
    timeoutMs: settings.evaluationTimeoutMs
  })
  const tokenDigest = digestToken(token)
  const sockets = new Set()
  const server = httpModule.createServer((request, response) => {
    void handleRequest(request, response).catch(error => {
      logger.error('Request failed:', error)
      if (!response.headersSent) {
        sendJson(response, 500, { error: 'Internal server error.' })
      } else {
        response.end()
      }
    })
  })

  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })

  async function handleRequest (request, response) {
    const pathname = getPathname(request.url)

    setSecurityHeaders(response)

    if (request.method === 'GET' && pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end(WEB_CONSOLE_PAGE)
      return
    }

    if (request.method === 'GET' && pathname === '/favicon.ico') {
      response.writeHead(204)
      response.end()
      return
    }

    if (pathname === '/api/context' || pathname === '/api/evaluate') {
      if (!isAuthorized(request, tokenDigest)) {
        response.setHeader('www-authenticate', 'Bearer realm="Mineflayer Web Console"')
        sendJson(response, 401, { error: 'A valid console token is required.' })
        return
      }
    }

    if (request.method === 'GET' && pathname === '/api/context') {
      sendJson(response, 200, {
        bot: String(bot.username || ''),
        bindings: ['bot', 'config', 'services', 'framework', 'console'],
        services: listServices(),
        plugins: listPlugins()
      })
      return
    }

    if (request.method === 'POST' && pathname === '/api/evaluate') {
      let body
      try {
        body = await readJsonBody(request, settings.maxBodyBytes)
      } catch (error) {
        sendJson(response, error.statusCode || 400, { error: error.message })
        return
      }

      if (!body || typeof body.code !== 'string' || !body.code.trim()) {
        sendJson(response, 400, { error: 'Request body must contain non-empty string field "code".' })
        return
      }

      const result = await evaluator.enqueue(body.code)
      sendJson(response, 200, result)
      return
    }

    sendJson(response, 404, { error: 'Not found.' })
  }

  await listen(server, settings.port, settings.host)

  const address = server.address()
  const actualPort = address && typeof address === 'object' ? address.port : settings.port
  const browserHost = isWildcardHost(settings.host) ? 'localhost' : formatUrlHost(settings.host)
  const url = `http://${browserHost}:${actualPort}/`
  const launchUrl = `${url}#${encodeURIComponent(token)}`

  logger.warn(`Full administrative JavaScript access is available at ${launchUrl}`)
  if (generatedToken) {
    logger.warn('The web console token is temporary and will change when the plugin restarts.')
  }

  let closed = false
  return Object.freeze({
    host: settings.host,
    port: actualPort,
    url,
    launchUrl,
    generatedToken,
    async close () {
      if (closed) return
      closed = true

      await new Promise(resolve => {
        server.close(resolve)
        if (typeof server.closeAllConnections === 'function') {
          server.closeAllConnections()
        } else {
          for (const socket of sockets) socket.destroy()
        }
      })
    }
  })
}

function createWebConsoleEvaluator ({
  bot,
  config = {},
  framework,
  getService = () => undefined,
  listServices = () => [],
  logger = console,
  timeoutMs = DEFAULT_EVALUATION_TIMEOUT_MS
}) {
  if (!bot) throw new Error('The web console evaluator requires a bot instance.')

  let activeLogs = null
  const consoleBridge = createConsoleBridge(logger, () => activeLogs)
  const services = createServiceProxy(getService, listServices)
  const effectiveFramework = framework || Object.freeze({
    config,
    getService,
    requireService (name) {
      const service = getService(name)
      if (service === undefined) throw new Error(`Required service "${name}" is not available.`)
      return service
    },
    listServices
  })
  const sandbox = {
    bot,
    config,
    services,
    framework: effectiveFramework,
    console: consoleBridge,
    Buffer,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    setImmediate,
    clearImmediate,
    queueMicrotask
  }
  const context = vm.createContext(sandbox, {
    name: 'Mineflayer Web Console',
    codeGeneration: { strings: true, wasm: false }
  })
  let tail = Promise.resolve()

  function enqueue (source) {
    const result = tail.then(() => evaluate(source))
    tail = result.catch(() => {})
    return result
  }

  async function evaluate (source) {
    const startedAt = Date.now()
    const logs = []
    activeLogs = logs

    try {
      let result = runSource(String(source), context, timeoutMs)
      if (isPromiseLike(result)) {
        result = await waitForResult(result, timeoutMs)
      }

      return {
        ok: true,
        result: inspectValue(result),
        logs,
        durationMs: Date.now() - startedAt
      }
    } catch (error) {
      return {
        ok: false,
        error: formatError(error),
        logs,
        durationMs: Date.now() - startedAt
      }
    } finally {
      activeLogs = null
    }
  }

  return Object.freeze({ enqueue, evaluate, context })
}

function runSource (source, context, timeoutMs) {
  const options = { timeout: timeoutMs, displayErrors: true }
  let script

  try {
    script = new vm.Script(source, { filename: 'web-console.js' })
  } catch (error) {
    if (!(error instanceof SyntaxError) || !containsAwait(source)) throw error
  }
  if (script) return script.runInContext(context, options)

  try {
    const expression = `(async () => (${source}\n))()`
    script = new vm.Script(expression, { filename: 'web-console.js' })
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  if (script) return script.runInContext(context, options)

  const statements = `(async () => {\n${source}\n})()`
  return new vm.Script(statements, { filename: 'web-console.js' }).runInContext(context, options)
}

function createServiceProxy (getService, listServices) {
  return new Proxy(Object.create(null), {
    get: (target, property) => typeof property === 'string' ? getService(property) : target[property],
    has: (target, property) => typeof property === 'string' && getService(property) !== undefined,
    ownKeys: () => listServices().map(service => service.name),
    getOwnPropertyDescriptor: (target, property) => {
      if (typeof property !== 'string') return undefined
      const value = getService(property)
      if (value === undefined) return undefined
      return { configurable: true, enumerable: true, value, writable: false }
    }
  })
}

function createConsoleBridge (logger, getActiveLogs) {
  const bridge = {}

  for (const level of ['debug', 'log', 'info', 'warn', 'error']) {
    bridge[level] = (...values) => {
      const entry = { level, text: values.map(inspectValue).join(' ') }
      const activeLogs = getActiveLogs()
      if (activeLogs) {
        activeLogs.push(entry)
      } else {
        const write = logger[level] || logger.log
        write.call(logger, entry.text)
      }
    }
  }

  return Object.freeze(bridge)
}

function normalizeSettings (config) {
  const host = typeof config.host === 'string' && config.host.trim()
    ? config.host.trim()
    : DEFAULT_HOST
  const port = integerInRange(config.port, DEFAULT_PORT, 0, 65535, 'port')
  const evaluationTimeoutMs = integerInRange(
    config.evaluationTimeoutMs,
    DEFAULT_EVALUATION_TIMEOUT_MS,
    25,
    60000,
    'evaluationTimeoutMs'
  )
  const maxBodyBytes = integerInRange(
    config.maxBodyBytes,
    DEFAULT_MAX_BODY_BYTES,
    1024,
    1024 * 1024,
    'maxBodyBytes'
  )
  const token = config.token == null ? '' : String(config.token).trim()

  if (token && Buffer.byteLength(token) < 16) {
    throw new Error('plugins.web-console.token must contain at least 16 bytes.')
  }

  return { host, port, evaluationTimeoutMs, maxBodyBytes, token }
}

function integerInRange (value, fallback, minimum, maximum, name) {
  if (value == null) return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new Error(`plugins.web-console.${name} must be an integer from ${minimum} to ${maximum}.`)
  }
  return number
}

function digestToken (token) {
  return crypto.createHash('sha256').update(token).digest()
}

function isAuthorized (request, expectedDigest) {
  const authorization = String(request.headers.authorization || '')
  const match = /^Bearer\s+(.+)$/i.exec(authorization)
  if (!match) return false

  const actualDigest = digestToken(match[1])
  return crypto.timingSafeEqual(actualDigest, expectedDigest)
}

function getPathname (requestUrl) {
  try {
    return new URL(requestUrl || '/', 'http://localhost').pathname
  } catch {
    return '/'
  }
}

function readJsonBody (request, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false

    request.on('data', chunk => {
      if (settled) return
      total += chunk.length
      if (total > maxBodyBytes) {
        settled = true
        const error = new Error(`Request body exceeds ${maxBodyBytes} bytes.`)
        error.statusCode = 413
        reject(error)
        return
      }
      chunks.push(chunk)
    })

    request.on('end', () => {
      if (settled) return
      settled = true
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const error = new Error('Request body must be valid JSON.')
        error.statusCode = 400
        reject(error)
      }
    })

    request.on('error', error => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

function setSecurityHeaders (response) {
  response.setHeader('cache-control', 'no-store')
  response.setHeader('content-security-policy', "default-src 'none'; connect-src 'self'; img-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  response.setHeader('referrer-policy', 'no-referrer')
  response.setHeader('x-content-type-options', 'nosniff')
  response.setHeader('x-frame-options', 'DENY')
}

function sendJson (response, statusCode, value) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function listen (server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = error => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      resolve()
    }

    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

function waitForResult (promise, timeoutMs) {
  let timer
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`Asynchronous evaluation exceeded ${timeoutMs} ms.`)), timeoutMs)
  })

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function containsAwait (source) {
  return /(^|[^\w$])await\b/.test(source)
}

function isPromiseLike (value) {
  return value && typeof value.then === 'function'
}

function inspectValue (value) {
  return util.inspect(value, {
    colors: false,
    depth: 5,
    maxArrayLength: 100,
    maxStringLength: 20000,
    breakLength: 100,
    compact: 3
  })
}

function formatError (error) {
  if (!error) return 'Unknown error'
  if (typeof error.stack === 'string') return error.stack
  return inspectValue(error)
}

function isWildcardHost (host) {
  return host === '0.0.0.0' || host === '::'
}

function formatUrlHost (host) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

module.exports = {
  createWebConsoleEvaluator,
  normalizeSettings,
  startWebConsole
}
