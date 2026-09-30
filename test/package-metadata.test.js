'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const packageJson = require('../package.json')
const fs = require('node:fs')
const path = require('node:path')

test('project pins pnpm and commits its lockfile', () => {
  assert.match(packageJson.packageManager, /^pnpm@10\.\d+\.\d+$/)
  const root = path.join(__dirname, '..')
  assert.ok(fs.existsSync(path.join(root, 'pnpm-lock.yaml')))
  assert.equal(fs.existsSync(path.join(root, 'package-lock.json')), false)
  assert.match(fs.readFileSync(path.join(root, '.npmrc'), 'utf8'), /^shamefully-hoist=true$/m)
})

test('authentication dependencies can generate UUIDs with the security overrides', () => {
  const { createRequire } = require('node:module')
  for (const dependency of ['@azure/msal-node', 'yggdrasil']) {
    const dependencyRequire = createRequire(require.resolve(dependency))
    const uuid = dependencyRequire('uuid')
    assert.equal(uuid.validate(uuid.v4()), true)
    assert.equal(dependencyRequire('uuid/package.json').version, '11.1.1')
  }
  const { CryptoProvider } = require('@azure/msal-node')
  assert.match(new CryptoProvider().createNewGuid(), /^[0-9a-f-]{36}$/)
  assert.equal(typeof require('mineflayer').createBot, 'function')
})
