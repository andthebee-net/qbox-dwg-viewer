/**
 * DWG 해석기 등록 — 사람이 보는 뷰어(main.js)와 헤드리스 렌더(headless.js)가 같은 것을 쓴다.
 *
 * 라이브러리는 블록 표를 읽기 전에 모델 공간을 임시 번호(핸들)로 먼저 만들어 두고, 파일의 진짜 모델 공간을 만나도 그것을
 * 그대로 쓴다. 그러면 모델 공간이 파일의 번호 · 배치 번호 · 소속을 갖지 못해
 *   - 'Model' 배치로 바꿀 때 `The specified block table record id … doesn't exist` 로 멈추고
 *   - 뒤에 같은 번호의 객체가 들어오면 모델 공간의 번호가 도중에 바뀌어, 그 사이에 그린 선이 빠진다(`layer … doesn't exist`).
 * 블록 표를 읽기 직전에, 아직 빈 임시 모델 공간을 빼서 파일의 것으로 만들어지게 한다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { AcDbDatabaseConverterManager, AcDbFileType } from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'
import { apply, boxOfPoints, corners, invert, multiply } from './geometry.js'

const MODEL_SPACE = '*MODEL_SPACE'

/** 같이 배포하는 글꼴에 없는 기호 — 없는 글자는 '?' 로 나오므로 같은 뜻의 글자로 바꾼다 */
const SYMBOLS = {
  '㎡': 'm²', '㎥': 'm³', '㎜': 'mm', '㎝': 'cm', '㎞': 'km', '㎏': 'kg', '℃': '°C', '≥': '>=', '≤': '<=', '∅': 'Ø', 'Φ': 'Ø', 'φ': 'ø', '※': '*',
  'Ⅰ': 'I', 'Ⅱ': 'II', 'Ⅲ': 'III', 'Ⅳ': 'IV', 'Ⅴ': 'V', '①': '(1)', '②': '(2)', '③': '(3)', '④': '(4)', '⑤': '(5)', '⑥': '(6)', '⑦': '(7)', '⑧': '(8)', '⑨': '(9)',
}
const SYMBOL = new RegExp(`[${Object.keys(SYMBOLS).join('')}]`, 'g')
const readable = text => text.replace(SYMBOL, ch => SYMBOLS[ch])

function replaceSymbols(model) {
  for (const block of model.tables.BLOCK_RECORD.entries) {
    for (const entity of block.entities ?? []) {
      for (const item of [entity, entity.text, ...(entity.attribs ?? []).flatMap(a => [a, a.text])]) {
        if (typeof item?.text === 'string')
          item.text = readable(item.text)
      }
    }
  }
}

/** db → 외부 참조 자르기 경계(블록 참조 번호 → 블록 안 좌표의 꼭짓점). 라이브러리는 읽기만 하고 그리지 않아 여기서 꺼내 둔다 */
const clipsByDb = new WeakMap()
const NO_CLIPS = new Map()
export const clipsOf = db => clipsByDb.get(db) ?? NO_CLIPS

/** 3×4 행렬(행 우선) → 평면 변환 */
const flat = m => [m[0], m[4], m[1], m[5], m[3], m[7]]

function readClips(model) {
  const clips = new Map()
  const owners = new Map((model.objects.DICTIONARY ?? []).map(d => [d.handle, d.ownerHandle]))
  const inserts = new Set()
  for (const block of model.tables.BLOCK_RECORD.entries) {
    for (const entity of block.entities ?? []) {
      if (entity.type === 'INSERT')
        inserts.add(entity.handle)
    }
  }
  for (const filter of model.objects.SPATIAL_FILTER ?? []) {
    // 자르기 경계는 블록 참조 → 확장 사전 → ACAD_FILTER 사전 → SPATIAL 로 매달려 있다
    let owner = filter.ownerHandle
    for (let i = 0; i < 4 && owner && !inserts.has(owner); i++)
      owner = owners.get(owner)
    const toWorld = filter.matrix && invert(flat(filter.matrix))
    let points = (filter.vertices ?? []).map(v => [v.x, v.y])
    if (!owner || !inserts.has(owner) || !toWorld || !filter.invertBlockMatrix || points.length < 2)
      continue
    if (points.length === 2) {
      const box = boxOfPoints(points)
      if (!box)
        continue
      points = corners(box)
    }
    const toBlock = multiply(flat(filter.invertBlockMatrix), toWorld)
    clips.set(owner, points.map(([x, y]) => apply(toBlock, x, y)))
  }
  return clips
}

class QboxDwgConverter extends AcDbLibreDwgConverter {
  processBlockTables(model, db) {
    clipsByDb.set(db, readClips(model))
    replaceSymbols(model)
    const blocks = db.tables.blockTable
    const own = model.tables.BLOCK_RECORD.entries.find(entry => entry.name?.toUpperCase() === MODEL_SPACE)
    const placeholder = blocks.getAt(MODEL_SPACE)
    const replace = own?.handle && placeholder && placeholder.objectId !== own.handle && placeholder.newIterator().next().done
    if (replace)
      blocks.remove(MODEL_SPACE)
    super.processBlockTables(model, db)
    // 지금 공간도 새 모델 공간을 가리키게 — 라이브러리가 임시 것을 붙들고 있을 수 있다
    if (replace)
      db.currentSpaceId = blocks.modelSpace.objectId
  }
}

export function registerDwgConverter(parserWorkerUrl) {
  AcDbDatabaseConverterManager.instance.register(
    AcDbFileType.DWG,
    new QboxDwgConverter({ convertByEntityType: false, useWorker: true, parserWorkerUrl }),
  )
}
