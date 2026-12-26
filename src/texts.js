/**
 * 도면 한 장(도면 테두리 안)에 적힌 글자와 붙여 넣은 표(OLE)의 원자료 — 자리와 함께.
 *
 * 그림에 보이는 것만 낸다: 꺼지거나 얼린 도면층 · 인쇄하지 않는 도면층(설계자 확인용 메모), 잘린 외부 참조의 경계 밖 글자는 뺀다.
 * 표의 원자료는 해석하지 않고 그대로 넘긴다 — 무엇이 들었는지는 받는 쪽이 읽는다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { AcDbBlockReference, AcDbMText, AcDbText } from '@mlightcad/data-model'
import { clipsOf } from './converter.js'
import { IDENTITY, boxOfPoints, containsPoint, intersect, invert, multiply, overlaps, ratioBox, transformBox } from './geometry.js'
import { affineOf, boxOf, clipPolygon } from './sheets.js'
import { plainText } from './title.js'

/** 한 장에서 내는 글자 수 · 글자 하나의 길이 상한 — 해칭을 글자로 그린 도면 방어 */
const WORDS_MAX = 30000
const TEXT_MAX = 200
/** 블록 안으로 들어가는 깊이 상한 — 자기를 다시 부르는 깨진 블록 방어 */
const DEPTH_MAX = 12

function hiddenLayers(db) {
  const names = new Set()
  for (const layer of db.tables.layerTable.newIterator()) {
    if (layer.isOff || layer.isFrozen || !db.isLayerDrawable(layer.name))
      names.add(layer.name)
  }
  return names
}

/**
 * @param sheet 도면 테두리 { x0, y0, x1, y1 }
 * @returns {{ words: [string, number, number, number, number, number][], embeds: { box: number[], data: Uint8Array }[] }}
 *   words = [글자, x, y, w, h, 글자 높이] — 자리는 도면 폭 · 높이 대비 0~1(왼쪽 위 기준), 글자 높이는 도면 폭 대비.
 *   embeds = 붙여 넣은 개체의 자리와 원자료
 */
export function contentOfSheet(db, sheet) {
  const clips = clipsOf(db)
  const hidden = hiddenLayers(db)
  const width = sheet.x1 - sheet.x0
  const words = []
  const embeds = []
  const round = v => Math.round(v * 1e5) / 1e5

  /** 그 객체가 도면에 보이는 상자 — 도면 밖 · 잘린 자리면 null */
  const placed = (entity, m, polygons) => {
    if (hidden.has(entity.layer) || entity.visibility === false)
      return null
    const local = boxOf(entity, clips)
    const box = local && transformBox(m, local)
    if (!box)
      return null
    const [x, y] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2]
    const inside = x >= sheet.x0 && x <= sheet.x1 && y >= sheet.y0 && y <= sheet.y1
    return inside && polygons.every(p => containsPoint(p, x, y)) ? ratioBox(box, sheet).map(round) : null
  }
  const pushText = (entity, m, polygons) => {
    const text = plainText(entity instanceof AcDbMText ? entity.contents : entity.textString).slice(0, TEXT_MAX)
    const box = text && words.length < WORDS_MAX ? placed(entity, m, polygons) : null
    if (box)
      words.push([text, ...box, round(entity.height * Math.hypot(m[2], m[3]) / width)])
  }
  const walk = (entities, m, area, polygons, depth) => {
    const back = invert(m)
    const local = back && transformBox(back, area)
    if (!local || depth > DEPTH_MAX)
      return
    for (const entity of entities) {
      if (entity instanceof AcDbText || entity instanceof AcDbMText) {
        pushText(entity, m, polygons)
        continue
      }
      if (entity.type === 'Ole2Frame') {
        const box = entity.oleObjectData?.length ? placed(entity, m, polygons) : null
        if (box)
          embeds.push({ box, data: entity.oleObjectData.slice() }) // 도면 전체 버퍼의 일부다 — 메시지로 보낼 때 통째로 복사되지 않게
        continue
      }
      // 0 층에 놓인 블록은 안의 객체가 저마다의 도면층을 따른다
      if (!(entity instanceof AcDbBlockReference) || (hidden.has(entity.layer) && entity.layer !== '0'))
        continue
      for (const attribute of entity.attributeIterator())
        pushText(attribute, m, polygons)
      const block = entity.drawableBlockTableRecord
      const box = boxOf(entity, clips)
      if (!block || !box || !overlaps(box, local))
        continue
      const inner = multiply(m, affineOf(entity))
      const clip = clipPolygon(entity, clips, m)
      const visible = clip ? intersect(area, boxOfPoints(clip) ?? area) : area
      if (visible)
        walk(block.newIterator(), inner, visible, clip ? [...polygons, clip] : polygons, depth + 1)
    }
  }
  walk(db.tables.blockTable.modelSpace.newIterator(), IDENTITY, sheet, [], 0)
  return { words, embeds }
}
