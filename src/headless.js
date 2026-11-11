/**
 * 헤드리스 렌더 진입 — 도면을 배치(출력 도곽)마다 쪽 그림으로 바꾼다. 사람이 보는 화면이 아니다. 두 가지로 쓴다:
 *
 *  1) 브라우저 자동화 — 서버의 tools/dwg-render 가 이 페이지를 열어 `window.qboxHeadless` 를 부르고 쪽마다 화면을 찍는다
 *       open(url, name)            → 배치 목록 [{ btrId, name, isModel, tabOrder, paper: { width, height } | null, empty }]
 *       pages(layouts, longEdge?)  → 찍을 쪽 [{ …배치, width, height }] — 쪽 고르기 규칙(아래 '쪽 고르기')
 *       show(btrId, w, h)          → 그 배치를 w×h px 화면에 흰 배경으로 맞춰 그린다 (끝나면 돌아온다)
 *       canvasRect()               → 찍을 영역 { x, y, width, height }
 *
 *  2) 끼워 넣기 — 다른 웹 프로그램이 숨은 iframe 으로 끼우고 메시지로 도면을 넘기면 쪽마다 PNG 를 돌려준다
 *       뷰어 → 끼워 넣는 쪽  { type: 'dwg-render:ready' }                          // 받을 준비가 됐다
 *       끼워 넣는 쪽 → 뷰어  { type: 'dwg-render:start', id, url, name, longEdge? } // 같은 오리진의 부모 창이 보낸 것만 받는다
 *       뷰어 → 끼워 넣는 쪽  { type: 'dwg-render:page', id, index, total, name, width, height, blob }  // 쪽마다 (index 는 0 부터, name 은 배치 이름, blob 은 PNG)
 *                            { type: 'dwg-render:done', id, pages }               // 끝 (pages = 쪽 수)
 *                            { type: 'dwg-render:error', id, message }            // 실패 (한 번에 한 작업 — 진행 중에 또 오면 이것으로 답한다)
 *
 * 사람이 보는 뷰어(main.js)와 같은 해석기를 쓴다 — 결과도 같다. 두 쓰임이 같은 규칙으로 쪽을 고르고 같은 방법으로 그린다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import {
  AcApDocManager,
  AcApSettingManager,
  LIBREDWG_PARSER_WORKER_FILE,
  MTEXT_RENDERER_WORKER_FILE,
  layoutBackgroundColorFromRgb,
} from '@mlightcad/cad-simple-viewer'
import { AcDbDatabaseConverterManager, AcDbFileType, acdbHostApplicationServices } from '@mlightcad/data-model'
import { AcDbLibreDwgConverter } from '@mlightcad/libredwg-converter'

const asset = path => new URL(path, document.baseURI).href
const container = document.getElementById('cad')
// 끼워 넣은 경우에만 메시지로 일한다 — 브라우저 자동화는 이 페이지를 바로 연다
const host = window.parent === window ? null : window.parent

// 쪽 그림은 화면 px = 그림 px 로 그린다 — 고해상도 화면 · 브라우저 확대에서도 서버 렌더(배율 1)와 같은 크기 · 같은 선 굵기.
// 브라우저 자동화는 여는 쪽이 배율 1 로 맞춰 연다
if (host)
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 1 })

const dwgParserUrl = asset(`workers/${LIBREDWG_PARSER_WORKER_FILE}`)
AcDbDatabaseConverterManager.instance.register(
  AcDbFileType.DWG,
  new AcDbLibreDwgConverter({ convertByEntityType: false, useWorker: true, parserWorkerUrl: dwgParserUrl }),
)

const manager = AcApDocManager.createInstance({
  container,
  autoResize: true,
  baseUrl: asset('cad-data/'),
  webworkerFileUrls: { dwgParser: dwgParserUrl, mtextRender: asset(`workers/${MTEXT_RENDERER_WORKER_FILE}`) },
  builtinOpenFileDialog: false,
  notificationCenter: false,
  disableExport: true,
})
for (const key of [
  'isShowCommandLine',
  'isShowCoordinate',
  'isShowEntityInfo',
  'isShowLanguageSelector',
  'isShowRibbon',
  'isShowToolbar',
  'isShowShortCutToolbar',
  'isShowStats',
]) {
  AcApSettingManager.instance.set(key, false, { persist: false })
}

const fontsReady = manager.loadDefaultFonts(['nanumgothic']).catch(() => undefined)
const WHITE = layoutBackgroundColorFromRgb(0xffffff)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
// 숨은 iframe · 뒤로 간 탭에서는 화면 갱신(requestAnimationFrame)이 멈출 수 있다 — 끼워 넣은 경우에만 타이머로도 넘어간다.
// 끼워 넣은 경우는 화면에 내보낸 결과가 아니라 그린 그 자리의 캔버스를 읽으므로 화면 갱신을 기다리지 않아도 된다
const FRAME_FALLBACK_MS = 250
function nextFrame() {
  return new Promise((resolve) => {
    const timer = host ? setTimeout(resolve, FRAME_FALLBACK_MS) : undefined
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer)
      resolve()
    }))
  })
}

async function idle(ms = 120000) {
  await manager.curView.waitUntilIdle(ms)
}

/** 끼워 넣은 쪽에 그대로 보여 줄 수 있는 실패 사유 — 마침표 없는 짧은 말(목록의 사유 칸에 들어간다). 그 밖의 오류는 '도면 변환 실패'로 바꾼다 */
class RenderError extends Error {}

function paperOf(layout) {
  const size = layout.plotPaperSize
  if (!size || !(size.x > 0) || !(size.y > 0))
    return null
  // 회전(90° · 270°)이면 가로세로를 바꾼다
  const rotated = layout.plotRotation === 1 || layout.plotRotation === 3
  return rotated ? { width: size.y, height: size.x } : { width: size.x, height: size.y }
}

function isEmptyBox(box) {
  if (!box)
    return true
  const min = box.min ?? box.minPoint
  const max = box.max ?? box.maxPoint
  if (!min || !max)
    return true
  return !(max.x > min.x) || !(max.y > min.y)
}

/**
 * 배치에 그릴 것이 하나도 없는가 — 한 번도 열지 않은 배치(기본으로 딸려 있는 '배치1' · 'Layout1')가 그렇다.
 * 그런 배치도 범위 · 한계에는 기본값(0,0 ~ 12,9)이 들어 있어 상자만 보면 빈 배치로 가려지지 않는다.
 */
function hasNoEntities(db, layout) {
  const record = db.tables.blockTable.getIdAt(layout.blockTableRecordId)
  if (!record)
    return false
  return record.newIterator().next().done === true
}

async function open(url, name) {
  await fontsReady
  const res = await fetch(url, { credentials: 'omit' })
  if (!res.ok)
    throw new RenderError(`파일 수신 실패 (${res.status})`)
  const content = await res.arrayBuffer()
  const ok = await manager.openDocument(name, content, {
    minimumChunkSize: 1000,
    convertAllLayouts: true,
    cooperativeYield: false,
    skipSpatialIndex: true,
    sysVars: { modelbkcolor: WHITE, paperbkcolor: WHITE, lwdisplay: true },
  })
  if (!ok)
    throw new RenderError('도면 해석 실패')
  await idle()
  const db = manager.curDocument.database
  const modelId = db.tables.blockTable.modelSpace.objectId
  const layouts = []
  for (const layout of db.objects.layout.newIterator()) {
    layouts.push({
      btrId: String(layout.blockTableRecordId),
      name: layout.layoutName,
      isModel: layout.blockTableRecordId === modelId,
      tabOrder: layout.tabOrder ?? 0,
      paper: paperOf(layout),
      empty: hasNoEntities(db, layout) || (isEmptyBox(layout.extents) && isEmptyBox(layout.limits)),
    })
  }
  layouts.sort((a, b) => (a.isModel === b.isModel ? a.tabOrder - b.tabOrder : a.isModel ? -1 : 1))
  return layouts
}

// ── 쪽 고르기 — 서버 렌더(tools/dwg-render)와 끼워 넣기(dwg-render:start)가 같이 쓴다 ──

/** 쪽 긴 변 기본값(px) — A2 를 150dpi 로 찍은 크기 */
const DEFAULT_LONG_EDGE = 3508
/** 한 쪽의 긴 변 상한 — 헤드리스 GPU(SwiftShader)의 텍스처 한도 안 */
const MAX_EDGE = 8192
const MIN_EDGE = 256

/** 찍을 배치 — 비어 있지 않은 출력 배치(탭 순서), 하나도 없으면 모델 공간 한 장 */
function pickSheets(layouts) {
  const paper = layouts.filter(l => !l.isModel && !l.empty).sort((a, b) => a.tabOrder - b.tabOrder)
  if (paper.length)
    return paper
  const model = layouts.find(l => l.isModel)
  return model ? [model] : layouts.slice(0, 1)
}

/** 쪽 px 크기 — 출력 용지 비율(없으면 A3 가로 √2 비율)에 긴 변을 맞춘다 */
function sheetPixels(sheet, edge) {
  const ratio = sheet.paper && sheet.paper.width > 0 && sheet.paper.height > 0
    ? sheet.paper.width / sheet.paper.height
    : Math.SQRT2
  const long = Math.max(MIN_EDGE, Math.min(MAX_EDGE, Math.round(edge)))
  const short = Math.max(MIN_EDGE, Math.round(long / Math.max(ratio, 1 / ratio)))
  return ratio >= 1 ? { width: long, height: short } : { width: short, height: long }
}

/**
 * 찍을 쪽 — `open` 이 돌려준 배치 목록에서 고르고 쪽마다 px 크기를 붙인다.
 * `all` 이면 고르지 않고 전부(모델 공간 · 빈 배치 포함).
 */
function pages(layouts, longEdge = DEFAULT_LONG_EDGE, { all = false } = {}) {
  const sheets = all ? layouts : pickSheets(layouts)
  return sheets.map(sheet => ({ ...sheet, ...sheetPixels(sheet, longEdge) }))
}

async function show(btrId, width, height) {
  container.style.width = `${width}px`
  container.style.height = `${height}px`
  await nextFrame()
  const view = manager.curView
  const db = manager.curDocument.database
  const layoutManager = acdbHostApplicationServices().layoutManager
  layoutManager.setCurrentLayoutBtrId(btrId, db)
  await idle()
  // 흰 바탕 — 흰 선(ACI 7)은 라이브러리가 검정으로 바꾼다. 읽기 모드(선 전부 검정)는 쓰지 않는다: 색 채움 상자가 검게 되어 그 안 글자가 묻힌다
  view.backgroundColor = 0xffffff
  await nextFrame()
  // 크기가 반영될 때까지 (ResizeObserver 는 디바운스된다)
  for (let i = 0; i < (host ? 4 : 20) && (view.width !== width || view.height !== height); i++)
    await sleep(50)
  // 끼워 넣은 경우 — 그래도 안 왔으면(숨은 iframe 에서는 ResizeObserver 가 쉴 수 있다) 직접 반영한다
  if (host && (view.width !== width || view.height !== height))
    view.onWindowResize()
  // 처음 보는 배치는 라이브러리가 뒤늦게 한 번 더 자기 맞춤을 건다 — 그것이 지나간 뒤 도면 범위에 다시 맞춘다
  const fit = () => {
    const extents = view.getDrawingExtents()
    if (!isEmptyBox(extents))
      view.zoomTo(extents, 1.02)
  }
  fit()
  await idle()
  await sleep(400)
  await idle()
  fit()
  view.activeLayoutView.render(view.cadScene)
  await nextFrame()
  await nextFrame()
  return { width: view.width, height: view.height, active: String(view.activeLayoutBtrId) }
}

function canvasRect() {
  const rect = manager.curView.canvas.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

window.qboxHeadless = { open, pages, show, canvasRect }

// ── 끼워 넣기 — 메시지로 도면을 받아 쪽마다 PNG 를 돌려준다 ──

/**
 * 지금 그려진 배치를 width×height PNG 로.
 * WebGL 그리기 버퍼는 화면에 한 번 내보내면 비워진다 — 다시 그린 바로 그 자리에서(기다리지 않고) 2D 캔버스로 옮긴다.
 */
async function snapshot(width, height) {
  const view = manager.curView
  // 그리기 장치를 잃었으면(그래픽 메모리 부족 등) 빈 그림이 나온다 — 흰 쪽을 돌려주지 않고 실패로 알린다
  if ((view.canvas.getContext('webgl2') ?? view.canvas.getContext('webgl'))?.isContextLost())
    throw new RenderError('그래픽 메모리 부족 — 도면 변환 실패')
  const sheet = document.createElement('canvas')
  sheet.width = width
  sheet.height = height
  const ctx = sheet.getContext('2d')
  if (!ctx)
    throw new RenderError('쪽 그림 생성 실패')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  view.activeLayoutView.render(view.cadScene)
  ctx.drawImage(view.canvas, 0, 0, width, height)
  const blob = await new Promise(resolve => sheet.toBlob(resolve, 'image/png'))
  // 큰 쪽은 수십 MB — 캔버스 메모리를 바로 돌려준다
  sheet.width = 0
  sheet.height = 0
  if (!blob)
    throw new RenderError('쪽 그림 생성 실패')
  return blob
}

let busy = false

async function exportPages({ id, url, name, longEdge }) {
  const reply = (type, body) => host.postMessage({ type, id, ...body }, window.location.origin)
  if (busy) {
    reply('dwg-render:error', { message: '다른 도면 변환 진행 중' })
    return
  }
  busy = true
  try {
    if (!/\.(?:dwg|dxf)$/i.test(name))
      throw new RenderError('DWG · DXF 파일만 변환 가능')
    const edge = Number.isFinite(longEdge) && longEdge > 0 ? longEdge : DEFAULT_LONG_EDGE
    const sheets = pages(await open(url, name), edge)
    // 배치도 모델 공간도 비었으면(깨진 파일도 이렇게 열린다) 흰 쪽을 돌려주지 않는다
    if (!sheets.length || sheets.every(sheet => sheet.empty))
      throw new RenderError('도면에 그릴 내용 없음')
    for (const [index, sheet] of sheets.entries()) {
      const shown = await show(sheet.btrId, sheet.width, sheet.height)
      // 그릴 자리가 쪽 크기가 아니면(끼워 넣은 쪽이 iframe 을 display:none 으로 둔 경우 등) 찌그러진 그림이 나온다
      if (shown.width !== sheet.width || shown.height !== sheet.height)
        throw new RenderError('도면 변환 화면 크기 설정 실패')
      const blob = await snapshot(sheet.width, sheet.height)
      reply('dwg-render:page', { index, total: sheets.length, name: sheet.name, width: sheet.width, height: sheet.height, blob })
    }
    reply('dwg-render:done', { pages: sheets.length })
  }
  catch (error) {
    // 예상하지 못한 오류는 사유를 일반 문구로 바꿔 보내고, 원인은 이 페이지의 콘솔에 남긴다
    if (!(error instanceof RenderError))
      console.error('[dwg-render]', error)
    reply('dwg-render:error', { message: error instanceof RenderError ? error.message : '도면 변환 실패' })
  }
  finally {
    busy = false
  }
}

if (host) {
  window.addEventListener('message', (event) => {
    // 같은 오리진의 부모 창이 보낸 요청만 — 다른 사이트가 이 페이지를 끼워 넣어 파일을 열게 하지 못한다
    if (event.origin !== window.location.origin || event.source !== host)
      return
    const data = event.data
    if (data?.type !== 'dwg-render:start' || typeof data.url !== 'string' || typeof data.name !== 'string')
      return
    void exportPages(data)
  })
  host.postMessage({ type: 'dwg-render:ready' }, window.location.origin)
}
