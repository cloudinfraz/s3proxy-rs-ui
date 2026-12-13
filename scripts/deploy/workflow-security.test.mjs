import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const deployWorkflow = readFileSync(new URL('../../.github/workflows/deploy-ui.yml', import.meta.url), 'utf8')
const deployAction = readFileSync(new URL('../../.github/actions/deploy-ui/action.yml', import.meta.url), 'utf8')
const deploy = `${deployWorkflow}\n${deployAction}`
const deployedTest = readFileSync(new URL('./test-ui-aks-job.sh', import.meta.url), 'utf8')
const publisher = readFileSync(new URL('../../.github/workflows/publish-ui-image.yml', import.meta.url), 'utf8')
const release = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')

test('UI deployments do not delete existing network isolation', () => {
  assert.doesNotMatch(deploy, /kubectl[^\n]*delete\s+(?:networkpolicy|networkpolicies|netpol)\b/)
  assert.doesNotMatch(deploy, /kubectl[^\n]*apply[^\n]*--prune/)
  assert.match(deployedTest, /s3proxy\.rs\/access-ui: "true"/)
  assert.match(deploy, /scripts\/deploy\/test-ui-aks-job\.sh/)
  assert.doesNotMatch(deploy, /port-forward|playwright\.deployed/)
})

test('publication and deployment offer only the single dev AKS environment (GitHub environment staging)', () => {
  for (const workflow of [deployWorkflow, publisher]) {
    const dispatch = workflow.split('  workflow_dispatch:\n')[1].split('\nconcurrency:')[0]
    assert.match(dispatch, /type: choice\s+options: \[staging\]\s+default: staging/)
    assert.doesNotMatch(workflow, /production|options: \[[^\]]*,/)
  }
})

test('deployment trusts only the main publisher identity and checks source before Azure login', () => {
  assert.match(deploy, /github\.ref == 'refs\/heads\/main'/)
  assert.match(deploy, /identity='https:\/\/github.com\/cloudinfraz\/s3proxy-rs-ui\/\.github\/workflows\/publish-ui-image.yml@refs\/heads\/main'/)
  assert.match(deploy, /cosign verify --certificate-identity "\$identity"/)
  assert.doesNotMatch(deploy, /--certificate-identity-regexp/)
  assert.ok(deployWorkflow.indexOf('verify-release-source.mjs') < deployWorkflow.indexOf('uses: azure/login@'))
  assert.ok(deployWorkflow.indexOf('uses: azure/login@') < deployWorkflow.indexOf('uses: ./.github/actions/deploy-ui'))
})

test('Deploy UI keeps one gated job with main-only, repository, digest and OIDC interlocks', () => {
  const job = deployWorkflow.split('jobs:\n')[1]
  assert.equal(job.match(/^  [a-z-]+:$/gm).length, 1)
  assert.match(job, /if: github\.repository == 'cloudinfraz\/s3proxy-rs-ui' && github\.ref == 'refs\/heads\/main'/)
  assert.match(job, /^    environment: \$\{\{ inputs\.deployment_environment \}\}$/m)
  assert.match(job, /permissions:\s+contents: read\s+id-token: write\n/)
  assert.match(job, /\[\[ "\$UI_DIGEST" =~ \^sha256:\[0-9a-f\]\{64\}\$ \]\]/)
  assert.ok(job.indexOf('UI_DIGEST" =~') < job.indexOf('uses: azure/login@'))
  assert.doesNotMatch(deployWorkflow.split('jobs:\n')[0], /id-token:/)
})

test('Publish UI image with deploy_to_aks needs exactly one staging approval', () => {
  const jobs = publisher.split('jobs:\n')[1]
  assert.deepEqual(jobs.match(/^  [a-z-]+:$/gm), ['  validate:', '  publish:'])
  assert.equal(publisher.match(/^    environment:/gm).length, 1)
  assert.doesNotMatch(publisher, /uses: \.\/\.github\/workflows\/|secrets: inherit/)
  const publication = jobs.split('  publish:\n')[1]
  assert.match(publication, /^    environment: \$\{\{ inputs\.release_environment \}\}$/m)
  assert.match(publication, /needs: validate/)
  assert.match(publication, /permissions:\s+contents: read\s+id-token: write\n/)
  assert.match(publication, /group: \$\{\{ inputs\.deploy_to_aks && format\('deploy-ui-\{0\}', inputs\.release_environment\)/)
  const validation = jobs.split('  publish:\n')[0]
  assert.match(validation, /if: github\.repository == 'cloudinfraz\/s3proxy-rs-ui' && github\.ref == 'refs\/heads\/main'/)
  const deployStep = publication.split('      - name: Deploy and verify signed UI\n')[1]
  assert.ok(publication.indexOf('cosign sign') < publication.indexOf('uses: ./.github/actions/deploy-ui'))
  assert.match(deployStep, /^        if: inputs\.deploy_to_aks$/m)
  assert.match(deployStep, /UI_DIGEST: \$\{\{ steps\.ui\.outputs\.digest \}\}/)
  assert.match(deployStep, /UI_REVISION: \$\{\{ github\.sha \}\}/)
})

test('shared deploy action keeps cosign identity pin and immutable digest checks', () => {
  assert.match(deployAction, /using: composite/)
  assert.doesNotMatch(deployAction, /secrets\.|vars\.|environment:|azure\/login@|\$\{\{ inputs\./)
  assert.match(deployAction, /identity='https:\/\/github.com\/cloudinfraz\/s3proxy-rs-ui\/\.github\/workflows\/publish-ui-image.yml@refs\/heads\/main'/)
  assert.ok(deployAction.indexOf('cosign verify') < deployAction.indexOf('kubectl apply'))
  assert.ok(deployAction.indexOf('image.revision') < deployAction.indexOf('kubectl apply'))
  assert.match(deployAction, /\[\[ "\$deployed" == "\$expected" \]\]/)
  for (const pin of deployAction.matchAll(/uses: (\S+)/g)) assert.match(pin[1], /@[a-f0-9]{40}$/)
})

test('ACR validation has no cloud identity or environment and gates publication', () => {
  const validation = publisher.split('  validate:\n')[1].split('  publish:\n')[0]
  const publication = publisher.split('  publish:\n')[1]
  assert.match(validation, /github\.ref == 'refs\/heads\/main'/)
  assert.match(validation, /verify-release-source.mjs/)
  assert.match(validation, /permissions:\s+contents: read/)
  assert.doesNotMatch(validation, /id-token:|secrets\.|^    environment:|azure\/login@/m)
  assert.doesNotMatch(publisher.split('jobs:\n')[0], /id-token:|attestations:/)
  assert.match(publication, /needs: validate/)
  assert.doesNotMatch(publication, /npm |npx /)
  assert.match(validation, /name: validated-ui-\$\{\{ github.sha \}\}/)
  assert.match(publication, /name: validated-ui-\$\{\{ github.sha \}\}/)
  assert.match(publication, /actions\/download-artifact@[a-f0-9]{40}/)
})

test('both publication entrypoints use the same release validation gate', () => {
  for (const workflow of [publisher, release]) {
    assert.match(workflow.split('  publish:\n')[0], /run: bash scripts\/release\/validate-ui.sh/)
    const publication = workflow.split('  publish:\n')[1]
    assert.doesNotMatch(publication, /npm |npx /)
    assert.match(publication, /actions\/download-artifact@[a-f0-9]{40}/)
  }
})