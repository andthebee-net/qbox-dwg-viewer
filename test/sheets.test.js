// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply, containsPoint, findSheets, invert, isPaperShape, multiply, ratioBox, readingOrder } from '../src/geometry.js'
import { plainText, readTitle } from '../src/title.js'

const sheet = (x, y, s = 1) => ({ x0: x, y0: y, x1: x + 420 * s, y1: y + 297 * s })
const dots = (b, n = 8) => Array.from({ length: n }, (_, i) => ({ x0: b.x0 + 10 + i * 5, y0: b.y0 + 20, x1: b.x0 + 12 + i * 5, y1: b.y0 + 22 }))

test('변환 — 되돌리면 제자리', () => {
  const m = multiply([0, 2, -2, 0, 5, 7], [1, 0, 0, 1, 3, 4])
  const [x, y] = apply(invert(m), ...apply(m, 11, 13))
  assert.ok(Math.abs(x - 11) < 1e-9 && Math.abs(y - 13) < 1e-9)
  assert.equal(invert([0, 0, 0, 0, 1, 1]), null)
})

test('글자 자리 — 왼쪽 위 기준 비율, 잘린 경계 안팎', () => {
  assert.deepEqual(ratioBox({ x0: 142, y0: 297, x1: 184, y1: 326.7 }, sheet(100, 100)), [0.1, (397 - 326.7) / 297, 0.1, (326.7 - 297) / 297])
  const corner = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]]
  assert.ok(containsPoint(corner, 7, 8) && containsPoint(corner, 2, 2))
  assert.ok(!containsPoint(corner, 2, 8) && !containsPoint(corner, 12, 2))
})

test('용지 비율 — 가로 · 세로 모두, 정사각형은 아니다', () => {
  assert.ok(isPaperShape(sheet(0, 0)))
  assert.ok(isPaperShape({ x0: 0, y0: 0, x1: 297, y1: 420 }))
  assert.ok(!isPaperShape({ x0: 0, y0: 0, x1: 300, y1: 300 }))
})

test('도면 테두리 — 축척이 섞여도 찾고, 두 번 놓인 양식 · 빈 양식은 뺀다', () => {
  const boxes = [sheet(0, 400), sheet(500, 400), sheet(0, 0, 0.5), sheet(0, 400), sheet(2000, 0)]
  const content = [...dots(boxes[0]), ...dots(boxes[1]), ...dots(boxes[2])]
  assert.deepEqual(findSheets([{ kind: 'block', boxes }], content), [boxes[0], boxes[1], boxes[2]])
})

test('도면 테두리 — 내용을 절반도 덮지 못하면 나누지 않는다', () => {
  const frame = sheet(0, 0)
  const away = dots(sheet(5000, 0), 30)
  assert.deepEqual(findSheets([{ kind: 'block', boxes: [frame] }], [...dots(frame), ...away]), [])
})

test('네모만 있는 파일 — 같은 크기가 되풀이될 때만 도면 테두리로 본다', () => {
  const [a, b] = [sheet(0, 0), sheet(500, 0)]
  assert.deepEqual(findSheets([{ kind: 'rect', boxes: [a] }], dots(a)), [])
  assert.deepEqual(findSheets([{ kind: 'rect', boxes: [b, a] }], [...dots(a), ...dots(b)]), [a, b])
})

test('읽는 순서 — 위 줄부터, 줄 안에서는 왼쪽부터', () => {
  const [a, b, c] = [sheet(0, 400), sheet(500, 395), sheet(0, 0)]
  assert.deepEqual(readingOrder([c, b, a]), [a, b, c])
})

test('표제란 — 칸마다 한 글자인 번호와 여러 줄 도면명', () => {
  const at = (text, x, y, h = 1.5) => ({ text, x, y, h })
  const texts = [
    at('NAME OF DRAWING', 381, 52.7, 1), at('도면명', 381, 51.2, 1),
    at('901동 3~4층,', 386, 49), at('6~8층,10~12층', 385.3, 46), at(' 평면도', 388.4, 43),
    at('SCALE', 381, 40.2, 1), at('축척', 381, 38.7, 1), at('1/100', 396, 38), at('1/200', 396, 35.5),
    at('DRAWN NO.', 381, 32.7, 1), at('도면번호', 381, 31.2, 1),
    ...[['B', 381.2], ['9', 384.9], ['9', 388.5], ['1', 398], ['2', 401.6], ['3', 405.2]].map(([t, x]) => at(t, x, 26.8)),
    at('SHEET NO.', 381, 20.2, 1), at('000', 392, 14, 2),
    at('901동 3~4층 평면도', 250, 30, 4),
  ]
  const { area, ...read } = readTitle(texts, sheet(0, 0))
  assert.deepEqual(read, { number: 'B99-123', title: '901동 3~4층, 6~8층,10~12층 평면도' })
  // 오른쪽 아래 표제란 — 도면번호 줄부터 도면명 줄까지
  assert.ok(area.x > 0.9 && area.x + area.w <= 1 && area.y > 0.8 && area.y + area.h < 0.93)
})

test('표제란 — 칸 이름이 값 왼쪽에 있는 가로 표제란', () => {
  const at = (text, x) => ({ text, x, y: 10, h: 2 })
  assert.partialDeepStrictEqual(
    readTitle([at('도면명', 200), at('지하주차장 평면도', 215), at('축척', 300), at('1/200', 315), at('도면번호', 350), at('A-101', 370)], sheet(0, 0)),
    { number: 'A-101', title: '지하주차장 평면도' },
  )
})

test('표제란 — 같은 자리에 겹쳐 놓인 글자는 한 번만', () => {
  const at = (text, x) => ({ text, x, y: 26.8, h: 1.5 })
  const texts = [{ text: '도면번호', x: 381, y: 31.2, h: 1 }, at('K', 388.5), at('K', 388.55), at('1', 398), at('2', 401.6), at('3', 405.2)]
  assert.equal(readTitle(texts, sheet(0, 0)).number, 'K-123')
})

test('표제란이 없으면 빈 글자', () => {
  assert.deepEqual(readTitle([{ text: '1층 평면도', x: 100, y: 100, h: 3 }], sheet(0, 0)), { number: '', title: '', area: null })
})

test('서식 코드 제거', () => {
  assert.equal(plainText('{\\fGulim|b0|i0;벽체 전단\\P상세}'), '벽체 전단 상세')
  assert.equal(plainText('철근비 1%%% 초과 %%c13'), '철근비 1% 초과 Ø13')
})
