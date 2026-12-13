import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifyReleaseSource } from './verify-release-source.mjs'

const input = { environment: 'staging', revision: 'a'.repeat(40), ref: 'refs/heads/main', repository: 'cloudinfraz/s3proxy-rs-ui' }

// `staging` is the GitHub environment name of the single dev AKS environment; no production environment exists.
test('accepts only the staging (dev AKS) environment after fetching and checking main ancestry', () => {
  for (const environment of ['staging']) {
    const calls = []
    verifyReleaseSource({ ...input, environment, runCommand: (...args) => calls.push(args.slice(0, 2)) })
    assert.deepEqual(calls, [
      ['git', ['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']],
      ['git', ['merge-base', '--is-ancestor', input.revision, 'refs/remotes/origin/main']],
    ])
  }
})

test('rejects non-main refs, other repositories, unknown environments and malformed revisions before git', () => {
  for (const override of [
    { ref: 'refs/heads/feature' }, { ref: 'refs/tags/v1.0.0' }, { ref: 'refs/pull/1/merge' },
    { repository: 'fork/s3proxy-rs-ui' }, { environment: 'preview' }, { environment: '' },
    { environment: 'production' }, { environment: 'dev' }, { environment: 'copilot' }, { environment: 'Staging' },
    { revision: '--help' }, { revision: 'abc123' },
  ]) {
    assert.throws(() => verifyReleaseSource({ ...input, ...override, runCommand: () => assert.fail('git must not run') }))
  }
})

test('rejects every environment other than staging with the environment error before git', () => {
  for (const environment of ['production', 'dev', 'copilot', 'Staging', 'preview', '', undefined]) {
    assert.throws(
      () => verifyReleaseSource({ ...input, environment, runCommand: () => assert.fail('git must not run') }),
      /^Error: Unsupported protected environment$/,
    )
  }
})

test('fails closed when fetch or ancestry verification fails', () => {
  for (const failureAt of [1, 2]) {
    let calls = 0
    assert.throws(() => verifyReleaseSource({ ...input, runCommand: () => {
      calls += 1
      if (calls === failureAt) throw new Error('git failed')
    } }), /git failed/)
    assert.equal(calls, failureAt)
  }
})