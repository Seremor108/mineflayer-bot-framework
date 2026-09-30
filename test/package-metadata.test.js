'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const packageJson = require('../package.json')
const packageLock = require('../package-lock.json')

test('package-lock root metadata matches package.json', () => {
  const lockRoot = packageLock.packages['']

  assert.equal(packageLock.name, packageJson.name)
  assert.equal(packageLock.version, packageJson.version)
  assert.equal(lockRoot.name, packageJson.name)
  assert.equal(lockRoot.version, packageJson.version)
  assert.deepEqual(lockRoot.engines, packageJson.engines)
  assert.deepEqual(lockRoot.dependencies, packageJson.dependencies)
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
