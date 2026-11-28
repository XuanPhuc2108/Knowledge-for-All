import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyBookCoverLuminance } from '../src/lib/bookAmbient.ts'
import { isLocalPreviewAllowed } from '../src/lib/localPreview.ts'

test('local preview requires the explicit flag, development build, and a loopback host', () => {
  for (const hostname of ['localhost', '127.0.0.1', '::1', '[::1]']) {
    assert.equal(isLocalPreviewAllowed({ development: true, enabled: 'true', hostname }), true)
  }
})

test('local preview stays disabled on production hosts and without its exact flag', () => {
  assert.equal(isLocalPreviewAllowed({
    development: false,
    enabled: 'true',
    hostname: 'localhost',
  }), false)
  assert.equal(isLocalPreviewAllowed({
    development: true,
    enabled: 'true',
    hostname: 'booki-vn.vercel.app',
  }), false)
  assert.equal(isLocalPreviewAllowed({
    development: true,
    enabled: '1',
    hostname: '127.0.0.1',
  }), false)
  assert.equal(isLocalPreviewAllowed({
    development: true,
    enabled: undefined,
    hostname: 'localhost',
  }), false)
})

test('book cover brightness adapts ambient intensity for white, dark, and colorful covers', () => {
  assert.equal(classifyBookCoverLuminance(0.9), 'bright')
  assert.equal(classifyBookCoverLuminance(0.1), 'dark')
  assert.equal(classifyBookCoverLuminance(0.48), 'balanced')
  assert.equal(classifyBookCoverLuminance(Number.NaN), 'balanced')
})
