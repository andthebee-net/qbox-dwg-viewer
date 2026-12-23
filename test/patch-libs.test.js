// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { patchLineMaterial } from '../scripts/patch-libs.mjs'

const renderer = realpathSync(fileURLToPath(new URL('../node_modules/@mlightcad/three-renderer', import.meta.url)))
const source = readFileSync(join(renderer, '../../three/examples/jsm/lines/LineMaterial.js'), 'utf8')

test('굵은 선은 양면 — 거울로 뒤집어 놓은 블록의 선이 빠지지 않는다', () => {
  const patched = patchLineMaterial(source)
  // 넘겨받은 값(setValues)보다 먼저 — 복사한 재질이 자기 값을 지킨다
  assert.match(patched, /this\.isLineMaterial = true;\s+this\.side = 2;[^\n]*\s+this\.setValues\( parameters \);/)
})

test('라이브러리가 바뀌어 고칠 자리가 없으면 멈춘다', () => {
  assert.throws(() => patchLineMaterial('class LineMaterial {}'), /라이브러리 수정 자리 없음/)
})
