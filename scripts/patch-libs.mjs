// SPDX-License-Identifier: GPL-3.0-or-later
// 빌드 때 라이브러리에 넣는 작은 수정. 라이브러리 버전이 바뀌어 찾는 줄이 없으면 빌드를 멈춘다.

/**
 * 스플라인(NURBS) 한 점을 구할 때 모든 조절점을 재귀로 계산한다 — 값이 0 이 아닌 것은 그 구간에 걸린 (차수 + 1)개뿐이다.
 * 구간 밖 조절점은 더해도 0 이라 건너뛴다(부동소수 결과까지 같다). 조절점이 많은 도면에서 몇 분 걸리던 것이 몇 초로 준다.
 */
const NURBS_FILE = /@mlightcad\/geometry-engine\/lib\/util\/AcGeNurbsUtil\.js$/
const LOOP = 'for (var i = 0; i <= n; i++) {'
const SKIP = `${LOOP}\n        if (u < knots[i] || u >= knots[i + p + 1]) continue;`
const TARGETS = ['acgeEvaluateNurbsPoint', 'acgeEvaluateNurbsDerivatives']

export function patchNurbs(code) {
  let out = code
  for (const name of TARGETS) {
    const start = out.indexOf(`export function ${name}(`)
    const end = out.indexOf('\n}', start)
    const loop = out.indexOf(LOOP, start)
    if (start < 0 || loop < 0 || loop > end)
      throw new Error(`dwg-viewer: 라이브러리 수정 자리 없음 (${name}) — scripts/patch-libs.mjs 확인`)
    out = out.slice(0, loop) + SKIP + out.slice(loop + LOOP.length)
  }
  return out
}

/**
 * 굵은 선은 화면 좌표에서 만든 네모라 앞뒷면이 없는데, 거울로 뒤집어 놓은 블록에서는 three.js 가 앞뒷면을 바꿔 보고 그리지 않는다
 * — 좌우 대칭 세대의 가구 · 문 · 욕실이 통째로 빠졌다. 양면으로 그리게 한다.
 */
const LINE_FILE = /\/three\/examples\/jsm\/lines\/LineMaterial\.js$/
const FLAG = 'this.isLineMaterial = true;'

export function patchLineMaterial(code) {
  if (code.split(FLAG).length !== 2)
    throw new Error('dwg-viewer: 라이브러리 수정 자리 없음 (LineMaterial) — scripts/patch-libs.mjs 확인')
  return code.replace(FLAG, `${FLAG}\n\t\tthis.side = 2; // DoubleSide`)
}

const PATCHES = [[NURBS_FILE, patchNurbs], [LINE_FILE, patchLineMaterial]]

export function patchLibs() {
  const patched = new Set()
  return {
    name: 'qbox-dwg-viewer:patch-libs',
    apply: 'build',
    transform(code, id) {
      const found = PATCHES.find(([file]) => file.test(id.replaceAll('\\', '/')))
      if (!found)
        return null
      patched.add(found)
      return { code: found[1](code), map: null }
    },
    buildEnd(error) {
      if (!error && patched.size !== PATCHES.length)
        this.error('라이브러리 수정 대상 파일 없음 — scripts/patch-libs.mjs 확인')
    },
  }
}
