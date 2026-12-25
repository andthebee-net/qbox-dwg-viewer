/**
 * 도면 나누기 — 파일 하나의 모델 공간에 도면 수십 장이 놓인 CAD 를 도면 테두리마다 한 장씩 그린다.
 *
 * 전체를 한꺼번에 그리면 외부 참조가 장마다 통째로 되풀이되어 메모리가 수 GB 로 늘어 멈춘다. 그래서 도면을 해석만 해 두고,
 * 한 장에 걸치는 객체만 골라(큰 블록은 안쪽까지) 그린 뒤 비운다.
 * 외부 참조 자르기(XCLIP)는 라이브러리가 지원하지 않는다 — 잘린 블록은 따로 그려 그 경계로 오려 붙인다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { AcDbBlockReference, AcDbMText, AcDbPolyline, AcDbRenderingCache, AcDbText } from '@mlightcad/data-model'
import { AcTrMTextRenderer } from '@mlightcad/three-renderer'
import { clipsOf } from './converter.js'
import { IDENTITY, apply, boxOfPoints, contains, findSheets, grow, intersect, invert, isAxisRect, isPaperShape, multiply, overlaps, transformBox, union } from './geometry.js'
import { readTitle } from './title.js'

/** 이보다 작은 블록은 안을 고르지 않고 통째로 — 블록 그림을 다시 쓸 수 있어 더 빠르다 */
const WHOLE_BLOCK_ENTITIES = 400
/** 이보다 점이 많은 선은 한 화소보다 촘촘한 점을 솎아 그린다 — 기호 하나가 점 수십만 개인 도면이 있다 */
const DENSE_VERTICES = 500
/** 쪽 긴 변의 최대 px — 솎는 간격(반 화소)의 기준 */
const FINEST_EDGE = 8192
const boxes = new WeakMap()
const blockInfos = new WeakMap()

export function affineOf(ref) {
  const e = ref.getFullInsertionTransform().elements
  return [e[0], e[1], e[4], e[5], e[12], e[13]]
}

const isDense = entity => entity instanceof AcDbPolyline && entity.numberOfVertices > DENSE_VERTICES

/** 앞 점에서 `gap` 안에 있는 점을 뺀 선 — 처음과 끝은 남긴다 */
function thinned(polyline, gap) {
  const geo = polyline._geo
  const all = geo.vertices
  const vertices = [all[0]]
  for (let i = 1; i < all.length - 1; i++) {
    const last = vertices.at(-1)
    if (Math.hypot(all[i].x - last.x, all[i].y - last.y) >= gap)
      vertices.push(all[i])
  }
  vertices.push(all.at(-1))
  return Object.create(polyline, { _geo: { value: new geo.constructor(vertices, geo.closed) } })
}

/** 블록 정의의 상자 · 안쪽까지 센 객체 수 · 잘린 외부 참조가 있는가 */
function blockInfo(block, clips) {
  let info = blockInfos.get(block)
  if (info)
    return info
  info = { box: null, count: 0, clipped: false }
  blockInfos.set(block, info) // 자기를 다시 부르는 깨진 블록에서 멈추지 않게 먼저 넣는다
  for (const entity of block.newIterator()) {
    info.box = union(info.box, boxOf(entity, clips))
    // 점이 많은 선이 든 블록은 통째로 그리지 않고 안을 고르게 한다
    info.count += isDense(entity) ? WHOLE_BLOCK_ENTITIES + 1 : 1
    if (entity instanceof AcDbBlockReference) {
      const inner = entity.drawableBlockTableRecord
      const sub = inner ? blockInfo(inner, clips) : null
      info.count += sub?.count ?? 0
      info.clipped ||= clips.has(entity.objectId) || !!sub?.clipped
    }
  }
  return info
}

/** 외부 참조 자르기의 경계(그 참조가 놓인 공간 기준 — `outer` 를 주면 그 바깥 공간) — 자르지 않았으면 null */
export function clipPolygon(ref, clips, outer = IDENTITY) {
  const clip = clips.get(ref.objectId)
  if (!clip)
    return null
  const m = multiply(outer, affineOf(ref))
  return clip.map(([x, y]) => apply(m, x, y))
}

/** 객체의 상자(그 객체가 든 공간 기준) — 알 수 없으면 null */
export function boxOf(entity, clips) {
  if (boxes.has(entity))
    return boxes.get(entity)
  let box = null
  try {
    if (entity instanceof AcDbBlockReference) {
      const block = entity.drawableBlockTableRecord
      const inner = block ? blockInfo(block, clips).box : null
      if (inner) {
        const [cols, rows] = [Math.max(1, entity.columnCount), Math.max(1, entity.rowCount)]
        const last = [(cols - 1) * entity.columnSpacing, (rows - 1) * entity.rowSpacing]
        const spread = union(inner, { x0: inner.x0 + last[0], y0: inner.y0 + last[1], x1: inner.x1 + last[0], y1: inner.y1 + last[1] })
        box = transformBox(affineOf(entity), spread)
        const polygon = clipPolygon(entity, clips)
        if (box && polygon)
          box = intersect(box, boxOfPoints(polygon))
      }
    }
    else {
      const extents = entity.geometricExtents
      if (extents && extents.max.x >= extents.min.x && extents.max.y >= extents.min.y)
        box = boxOfPoints([[extents.min.x, extents.min.y], [extents.max.x, extents.max.y]])
    }
  }
  catch {
    box = null
  }
  boxes.set(entity, box)
  return box
}

/** 블록 정의 안의 도면 테두리 네모 — 용지 비율인 것 중 가장 큰 것(블록 전체 상자 포함) */
function frameOf(block, clips, depth = 0) {
  const candidates = []
  const whole = blockInfo(block, clips).box
  if (whole && isPaperShape(whole))
    candidates.push(whole)
  for (const entity of block.newIterator()) {
    if (entity instanceof AcDbPolyline) {
      const box = boxOf(entity, clips)
      if (box && isPaperShape(box))
        candidates.push(box)
    }
    else if (depth < 3 && entity instanceof AcDbBlockReference && entity.drawableBlockTableRecord) {
      const inner = frameOf(entity.drawableBlockTableRecord, clips, depth + 1)
      const box = inner && transformBox(affineOf(entity), inner)
      if (box && isPaperShape(box))
        candidates.push(box)
    }
  }
  const size = b => (b.x1 - b.x0) * (b.y1 - b.y0)
  return candidates.sort((a, b) => size(b) - size(a))[0] ?? null
}

// ── 표제란 글자 ──

/** 이보다 큰 블록은 도면 내용이다 — 표제란 글자를 찾으러 들어가지 않는다 */
const TITLE_BLOCK_ENTITIES = 2000
const blockTexts = new WeakMap()

function textOf(entity) {
  if (entity instanceof AcDbText)
    return { text: entity.textString, x: entity.position.x, y: entity.position.y, h: entity.height }
  if (entity instanceof AcDbMText) {
    // 여러 줄 글자의 자리는 왼쪽 위 — 아래쪽 자리로 맞춘다
    return { text: entity.contents, x: entity.location.x, y: entity.location.y - entity.height, h: entity.height }
  }
  return null
}

/** 공간(블록) 하나에 든 글자 — 작은 블록 안과 블록 속성까지 */
function textsIn(entities, clips, depth = 0) {
  const texts = []
  for (const entity of entities) {
    const own = textOf(entity)
    if (own) {
      texts.push(own)
      continue
    }
    if (!(entity instanceof AcDbBlockReference))
      continue
    for (const attribute of entity.attributeIterator()) {
      const value = textOf(attribute)
      if (value)
        texts.push(value)
    }
    const block = entity.drawableBlockTableRecord
    if (!block || depth >= 4 || clips.has(entity.objectId) || blockInfo(block, clips).count > TITLE_BLOCK_ENTITIES)
      continue
    if (!blockTexts.has(block))
      blockTexts.set(block, textsIn(block.newIterator(), clips, depth + 1))
    const m = affineOf(entity)
    const scale = Math.hypot(m[2], m[3])
    for (const t of blockTexts.get(block)) {
      const [x, y] = apply(m, t.x, t.y)
      texts.push({ text: t.text, x, y, h: t.h * scale })
    }
  }
  return texts
}

/**
 * 모델 공간에 놓인 도면들 — [{ x0, y0, x1, y1, number, title }] 도면번호 순. 테두리를 찾지 못하면 빈 배열
 */
export function sheetsOf(db) {
  const boxes = sheetBoxes(db)
  if (!boxes.length)
    return []
  const texts = textsIn(db.tables.blockTable.modelSpace.newIterator(), clipsOf(db))
  const sheets = boxes.map(box => ({ ...box, ...readTitle(texts.filter(t => t.x >= box.x0 && t.x <= box.x1 && t.y >= box.y0 && t.y <= box.y1), box) }))
  // 도면번호 순 — 번호가 같은 도면끼리는 읽는 순서 그대로, 번호를 못 읽은 도면은 맨 뒤
  return sheets.sort((a, b) => (a.number ? 0 : 1) - (b.number ? 0 : 1) || a.number.localeCompare(b.number, 'ko', { numeric: true }))
}

/** 모델 공간을 한 번에 그릴 때의 객체 수 — 블록은 놓인 횟수만큼 센다 */
export function drawnEntityCount(db) {
  const clips = clipsOf(db)
  let count = 0
  for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
    const block = entity instanceof AcDbBlockReference ? entity.drawableBlockTableRecord : null
    count += block ? blockInfo(block, clips).count * Math.max(1, entity.columnCount) * Math.max(1, entity.rowCount) : 1
  }
  return count
}

/** 모델 공간의 도면 테두리 — 읽는 순서. 테두리를 찾지 못하면 빈 배열 */
function sheetBoxes(db) {
  const clips = clipsOf(db)
  const blocks = new Map()
  const rects = new Map()
  const content = []
  for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
    const box = boxOf(entity, clips)
    if (entity instanceof AcDbBlockReference && entity.drawableBlockTableRecord) {
      const block = entity.drawableBlockTableRecord
      if (!blocks.has(block))
        blocks.set(block, { kind: 'block', frame: frameOf(block, clips), boxes: [] })
      const group = blocks.get(block)
      const frame = group.frame && !clips.has(entity.objectId) && transformBox(affineOf(entity), group.frame)
      if (frame && isPaperShape(frame)) {
        group.boxes.push(frame)
        continue
      }
    }
    else if (entity instanceof AcDbPolyline && box && isPaperShape(box)) {
      const key = `${(box.x1 - box.x0).toPrecision(3)}x${(box.y1 - box.y0).toPrecision(3)}`
      if (!rects.has(key))
        rects.set(key, { kind: 'rect', boxes: [] })
      rects.get(key).boxes.push(box)
    }
    if (box)
      content.push(box)
  }
  return findSheets([...blocks.values(), ...rects.values()], content)
}

// ── 한 장에 드는 것 고르기 ──

let serial = 0

/** 블록 참조를 안의 일부 객체만 든 것으로 — 원본은 그대로 두고 보이는 값만 바꾼 겉옷(프로토타입 = 원본) */
function partial(ref, block, entities) {
  const id = `QBOX${++serial}`
  const part = Object.create(block, {
    _entities: { value: entities, writable: true },
    // '*U' 로 시작하는 이름은 라이브러리가 블록 그림을 보관하지 않는다 — 한 번 쓰고 버린다
    name: { value: `*U_${id}` },
  })
  return Object.create(ref, {
    objectId: { value: id },
    drawableBlockTableRecord: { value: part },
    blockTableRecord: { value: part },
  })
}

/**
 * 한 장을 그리는 순서 — 첫 겹은 그대로 그리는 객체, 다음은 잘린 외부 참조마다 한 겹({ entities, polygon }).
 * @param region 도면 테두리(모델 공간 상자)
 */
export function sheetLayers(db, region) {
  const clips = clipsOf(db)
  const layers = []
  const gap = Math.max(region.x1 - region.x0, region.y1 - region.y0) / FINEST_EDGE / 2

  /** `chain` = 바깥 블록 참조부터 여기까지. 고른 객체를 돌려주고, 잘린 외부 참조는 겹으로 따로 낸다 */
  const select = (entities, toWorld, area, chain) => {
    const back = invert(toWorld)
    const local = back && transformBox(back, area)
    const picked = []
    if (!local)
      return picked
    for (const entity of entities) {
      const box = boxOf(entity, clips)
      if (box && !overlaps(box, local))
        continue
      if (!(entity instanceof AcDbBlockReference)) {
        picked.push(isDense(entity) ? thinned(entity, gap / Math.hypot(toWorld[0], toWorld[1])) : entity)
        continue
      }
      const block = entity.drawableBlockTableRecord
      if (!block || !box)
        continue
      const info = blockInfo(block, clips)
      const matrix = multiply(toWorld, affineOf(entity))
      const clip = clips.get(entity.objectId)
      const single = entity.columnCount <= 1 && entity.rowCount <= 1
      if (clip) {
        const polygon = clip.map(([x, y]) => apply(matrix, x, y))
        const seen = intersect(area, boxOfPoints(polygon) ?? area)
        if (!seen)
          continue
        const inner = select(block.newIterator(), matrix, seen, [...chain, [entity, block]])
        if (!inner.length)
          continue
        const ref = partial(entity, block, inner)
        // 경계가 이 장을 다 덮으면 오릴 것이 없다
        if (isAxisRect(polygon) && contains(boxOfPoints(polygon), area))
          picked.push(ref)
        else
          layers.push({ polygon, entities: [chain.reduceRight((part, [outer, owner]) => partial(outer, owner, [part]), ref)] })
        continue
      }
      if (!single || (!info.clipped && (info.count <= WHOLE_BLOCK_ENTITIES || contains(local, box)))) {
        picked.push(entity)
        continue
      }
      const inner = select(block.newIterator(), matrix, area, [...chain, [entity, block]])
      if (inner.length)
        picked.push(partial(entity, block, inner))
    }
    return picked
  }

  const base = select(db.tables.blockTable.modelSpace.newIterator(), IDENTITY, grow(region, 0.002), [])
  return [{ polygon: null, entities: base }, ...layers]
}

/**
 * 해석하는 동안 그리지 않고 모아 둔다 — 도면 수십 장이 든 파일은 통째로 그리면 메모리가 넘친다. 무엇을 그릴지는 해석이 끝난 뒤에 정한다.
 * 라이브러리가 그리는 길은 여럿이다: 읽는 대로(addEntity) · 바뀐 객체(updateEntity) · 배치를 볼 때 통째로(loadLayoutEntitiesIfNeeded) ·
 * 도면층이 바뀔 때 빠진 것 모두(convertMissingEntitiesOnLayer) — 하나라도 두면 파일을 연 뒤에 뒤에서 전체를 그린다
 *
 * @returns release() = 막은 것을 풀고 모아 둔 것을 그린다 · drop() = 모아 둔 것을 버리고 다음 파일까지 계속 막는다(`draw` 로만 그린다)
 */
export function holdDrawing(view) {
  const others = ['updateEntity', 'loadLayoutEntitiesIfNeeded', 'convertMissingEntitiesOnLayer']
  const missing = ['addEntity', ...others].find(name => typeof Object.getPrototypeOf(view)[name] !== 'function')
  if (missing)
    throw new Error(`라이브러리의 그리기 함수 없음: ${missing}`)
  let held = []
  view.addEntity = entities => void held?.push(entities)
  for (const name of others)
    view[name] = async () => {}
  return {
    release() {
      delete view.addEntity
      for (const name of others)
        delete view[name]
      for (const entities of held ?? [])
        view.addEntity(entities)
      held = null
    },
    drop() {
      held = null
    },
  }
}

/** 막아 둔 그리기를 지나쳐 바로 그린다 */
export const draw = (view, entities) => Object.getPrototypeOf(view).addEntity.call(view, entities)

/** 그려 둔 것을 비운다 — 도면 자료(db)와 도면층은 그대로 */
export function clearScene(view, layoutId) {
  view.abortConversion()
  const scene = view.cadScene
  const layout = scene.layouts.get(layoutId)
  if (layout) {
    layout.internalObject.removeFromParent()
    layout.clear()
    scene.layouts.delete(layoutId)
  }
  AcTrMTextRenderer.getInstance().resetMeshGlyphBatch()
  scene.addEmptyLayout(layoutId).isLoaded = true
}

/** 도면 한 장을 다 그린 뒤 블록 그림까지 비운다 */
export function clearBlockCache() {
  AcDbRenderingCache.instance.clear()
}

/** 화면 좌표의 오림 경로 — 도면 테두리를 width × height 에 꽉 채워 그릴 때 */
export function clipPath(polygon, region, w, h) {
  const path = new Path2D()
  polygon.forEach(([x, y], i) => {
    const px = (x - region.x0) / (region.x1 - region.x0) * w
    const py = (region.y1 - y) / (region.y1 - region.y0) * h
    if (i)
      path.lineTo(px, py)
    else
      path.moveTo(px, py)
  })
  path.closePath()
  return path
}

