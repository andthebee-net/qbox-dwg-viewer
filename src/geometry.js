/**
 * 평면 계산 — 도면 나누기(sheets.js)가 쓰는 순수 함수. 상자 = { x0, y0, x1, y1 }, 변환 = [a, b, c, d, e, f] (x' = a·x + c·y + e, y' = b·x + d·y + f)
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
export const IDENTITY = [1, 0, 0, 1, 0, 0]

export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** m 뒤에 n 을 적용한 변환이 아니라 m ∘ n — 먼저 n, 다음 m */
export const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300)
    return null
  const [a, b, c, d] = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det]
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

export function boxOfPoints(points) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    x0 = Math.min(x0, x)
    y0 = Math.min(y0, y)
    x1 = Math.max(x1, x)
    y1 = Math.max(y1, y)
  }
  return Number.isFinite(x0 + y0 + x1 + y1) ? { x0, y0, x1, y1 } : null
}

export const corners = b => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]
export const transformBox = (m, b) => boxOfPoints(corners(b).map(([x, y]) => apply(m, x, y)))
export const overlaps = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1
export const contains = (a, b) => a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1
export const width = b => b.x1 - b.x0
export const height = b => b.y1 - b.y0
export const area = b => width(b) * height(b)
export const union = (a, b) => !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }

export function intersect(a, b) {
  const box = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) }
  return box.x1 > box.x0 && box.y1 > box.y0 ? box : null
}

export function grow(b, ratio) {
  const [dx, dy] = [width(b) * ratio, height(b) * ratio]
  return { x0: b.x0 - dx, y0: b.y0 - dy, x1: b.x1 + dx, y1: b.y1 + dy }
}

/** 다각형 안의 점인가 */
export function containsPoint(polygon, x, y) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [polygon[i], polygon[j]]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
      inside = !inside
  }
  return inside
}

/** 도면 안의 상자 → [x, y, w, h] — 도면 폭 · 높이 대비 0~1, 왼쪽 위 기준 */
export const ratioBox = (b, sheet) => [
  (b.x0 - sheet.x0) / width(sheet),
  (sheet.y1 - b.y1) / height(sheet),
  width(b) / width(sheet),
  height(b) / height(sheet),
]

/** 축에 나란한 네모인가 — 네모이고 상자를 꽉 채우면 잘라 그리지 않고 상자로 고르기만 해도 된다 */
export function isAxisRect(points) {
  const box = boxOfPoints(points)
  if (!box || points.length !== 4)
    return false
  const near = (v, t, s) => Math.abs(v - t) <= s * 1e-6
  return points.every(([x, y]) => (near(x, box.x0, width(box)) || near(x, box.x1, width(box))) && (near(y, box.y0, height(box)) || near(y, box.y1, height(box))))
}

// ── 도면 테두리 찾기 ──

/** 용지 비율(가로 : 세로 = √2 : 1 — A 계열)에서 벗어나도 되는 폭 */
const RATIO_TOLERANCE = 0.05
/** 테두리 하나에 들어야 하는 최소 객체 수 · 모든 테두리가 덮어야 하는 객체 비율 */
const MIN_INSIDE = 5
const MIN_COVERAGE = 0.5
/** 한 파일에서 나누는 도면 수 상한 */
export const MAX_SHEETS = 400

export function isPaperShape(box) {
  const [w, h] = [width(box), height(box)]
  if (!(w > 0) || !(h > 0))
    return false
  return Math.abs(Math.max(w, h) / Math.min(w, h) / Math.SQRT2 - 1) <= RATIO_TOLERANCE
}

const centre = b => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]

/** 상자 안의 점 번호를 찾는 함수 — 점을 x 순으로 세워 두고 상자의 가로 범위만 본다(후보 수천 × 객체 수십만을 모두 견주지 않게) */
function pointFinder(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0])
  return (box) => {
    let [low, high] = [0, sorted.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (sorted[middle][0] < box.x0)
        low = middle + 1
      else
        high = middle
    }
    const inside = []
    for (let i = low; i < sorted.length && sorted[i][0] <= box.x1; i++) {
      if (sorted[i][1] >= box.y0 && sorted[i][1] <= box.y1)
        inside.push(i)
    }
    return inside
  }
}

/** 큰 것부터, 이미 고른 테두리와 겹치는 것은 뺀다(테두리 안의 상세 상자 · 같은 자리에 두 번 놓인 양식) */
function dropOverlapping(boxes) {
  const kept = []
  for (const box of [...boxes].sort((a, b) => area(b) - area(a))) {
    const clash = kept.some((k) => {
      const common = intersect(k, box)
      return common && area(common) > area(box) * 0.02
    })
    if (!clash)
      kept.push(box)
  }
  return kept
}

/** 위 줄부터, 줄 안에서는 왼쪽부터 — 세로로 절반 넘게 겹치면 같은 줄 */
export function readingOrder(boxes) {
  const rows = []
  for (const box of [...boxes].sort((a, b) => centre(b)[1] - centre(a)[1])) {
    const row = rows.find(r => Math.abs(centre(r[0])[1] - centre(box)[1]) < Math.min(height(r[0]), height(box)) / 2)
    if (row)
      row.push(box)
    else
      rows.push([box])
  }
  return rows.flatMap(row => row.sort((a, b) => a.x0 - b.x0))
}

/**
 * 도면 테두리 — 후보 묶음(같은 양식 블록 · 같은 크기의 네모)마다 겹치지 않게 고르고, 도면 내용을 가장 많이 덮는 묶음을 쓴다.
 * 양식 블록이 여럿(A1 · A3 양식을 섞은 파일)이면 블록 묶음끼리 합친다.
 *
 * @param groups [{ kind: 'block' | 'rect', boxes }] 용지 비율인 후보
 * @param content 모델 공간 객체의 상자(테두리 자신은 뺀 것)
 * @returns 읽는 순서의 테두리 상자. 나눌 것이 없으면 빈 배열
 */
export function findSheets(groups, content) {
  const pointsIn = pointFinder(content.map(centre))
  const judge = (boxes) => {
    const good = []
    const covered = new Set()
    for (const box of boxes) {
      const inside = pointsIn(box)
      if (inside.length < MIN_INSIDE)
        continue
      good.push(box)
      for (const i of inside)
        covered.add(i)
    }
    return { good, coverage: content.length ? covered.size / content.length : 0 }
  }
  const pick = (kind) => {
    const pool = groups.filter(g => g.kind === kind).map(g => judge(dropOverlapping(g.boxes))).filter(g => g.good.length)
    if (!pool.length)
      return null
    if (kind === 'block') {
      const merged = judge(dropOverlapping(pool.flatMap(g => g.good)))
      return merged.coverage >= MIN_COVERAGE ? merged.good : null
    }
    // 네모는 도면 안의 상세 틀일 수 있다 — 같은 크기가 둘 이상 되풀이될 때만
    const best = pool.filter(g => g.good.length > 1).sort((a, b) => b.coverage - a.coverage)[0]
    return best && best.coverage >= MIN_COVERAGE ? best.good : null
  }
  const found = pick('block') ?? pick('rect') ?? []
  return found.length <= MAX_SHEETS ? readingOrder(found) : []
}
