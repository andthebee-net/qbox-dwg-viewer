/**
 * 표제란 읽기 — 도면 한 장에 든 글자에서 도면번호 · 도면명을 찾는다(순수 함수).
 *
 * 표제란은 회사마다 다르지만 칸 이름('도면번호' · 'DRAWING NO.' …)은 같다. 칸 이름의 아래(또는 오른쪽)부터 다음 칸 이름 앞까지가 그 칸의 값이다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
const NUMBER = /^(?:도면번호|DRAWINGNO|DRAWINGNUMBER|DRAWNNO|DWGNO|DWGNUMBER|SHEETNUMBER)$/
const TITLE = /^(?:도면명|도면명칭|도면이름|DRAWINGTITLE|DRAWINGNAME|NAMEOFDRAWING|TITLEOFDRAWING|DWGTITLE|DWGNAME)$/
/** 값이 아니라 칸 이름인 글자 — 어디서 칸이 끝나는지 아는 데 쓴다 */
const OTHER = /^(?:사업명|공사명|프로젝트명|PROJECT|PROJECTTITLE|PROJECTNAME|주기|특기사항|NOTE|NOTES|축척|축적|SCALE|일자|날짜|작성일|DATE|일련번호|일렬번호|SHEETNO|SHEET|제도|작도|DRAWNBY|DRAWN|검토|CHECKEDBY|CHECKED|승인|APPROVEDBY|APPROVED|설계|DESIGNEDBY|DESIGNED|수정|개정|REVISION|REVISIONS|협력업체|협력설계|CONSULTANT|구분|KEYMAP)$/

/** MTEXT 서식 코드 · 특수 문자 코드를 뺀 글자 */
export function plainText(raw) {
  return String(raw ?? '')
    .replace(/\\P/g, ' ')
    .replace(/\\[A-Za-z][^;\\{}]*;/g, '')
    .replace(/\\~/g, ' ')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/[{}]/g, '')
    .replace(/%%[uoUO]/g, '')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/%%%/g, '%')
    .replace(/\s+/g, ' ')
    .trim()
}

const labelKey = text => text.toUpperCase().replace(/[\s.:·,()/_-]/g, '')
const isLabel = key => NUMBER.test(key) || TITLE.test(key) || OTHER.test(key)

/** 같은 줄끼리 — 위 줄부터, 줄 안에서는 왼쪽부터 */
function rowsOf(texts) {
  const rows = []
  // 복사하다 같은 자리에 겹쳐 놓인 같은 글자는 하나로
  const once = texts.filter((t, i) => !texts.slice(0, i).some(o => o.text === t.text && Math.hypot(o.x - t.x, o.y - t.y) < t.h * 0.5))
  for (const text of once.sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1)
    if (row && Math.abs(row[0].y - text.y) <= Math.max(row[0].h, text.h) * 0.6)
      row.push(text)
    else
      rows.push([text])
  }
  return rows.map(row => row.sort((a, b) => a.x - b.x))
}

/** 칸마다 한 글자씩 적은 번호('A' '3' '1'   '0' '2' '0')는 붙이고, 칸이 떨어진 곳은 '-' */
function joinNumber(texts) {
  const row = rowsOf(texts)[0]
  if (!row)
    return ''
  if (row.length < 3 || row.some(t => t.text.length > 1))
    return row.map(t => t.text).join('').replace(/\s+/g, '')
  const steps = row.slice(1).map((t, i) => t.x - row[i].x)
  const pitch = Math.min(...steps)
  return row.map((t, i) => (i && steps[i - 1] > pitch * 1.5 && t.text !== '-' && row[i - 1].text !== '-' ? '-' : '') + t.text).join('')
}

/**
 * @param texts [{ text, x, y, h }] 도면 테두리 안의 글자(왼쪽 아래 자리 · 글자 높이)
 * @param sheet 도면 테두리
 * @returns {{ number: string, title: string, area: { x: number, y: number, w: number, h: number } | null }}
 *   못 찾은 것은 빈 글자. area = 읽은 글자가 놓인 자리(도면 폭 · 높이 대비 0~1, 왼쪽 위 기준)
 */
export function readTitle(texts, sheet) {
  const items = texts.map(t => ({ ...t, text: plainText(t.text) })).filter(t => t.text).map(t => ({ ...t, key: labelKey(t.text) }))
  const labels = items.filter(t => isLabel(t.key))
  const slack = (sheet.x1 - sheet.x0) * 0.004

  const valueOf = (pattern) => {
    for (const label of labels.filter(t => pattern.test(t.key))) {
      // 두 나라 말로 적은 칸 이름('DRAWING NO.' 아래 '도면번호')은 한 칸이다
      const same = labels.filter(t => pattern.test(t.key) && Math.abs(t.x - label.x) <= slack * 4 && Math.abs(t.y - label.y) <= label.h * 4)
      const bottom = Math.min(...same.map(t => t.y))
      const others = labels.filter(t => !same.includes(t))
      const right = Math.min(sheet.x1, ...others.filter(t => t.x > label.x + label.h * 2 && Math.abs(t.y - label.y) <= label.h * 2).map(t => t.x))
      const floor = Math.max(sheet.y0, ...others.filter(t => t.y < bottom - label.h && t.x >= label.x - slack * 4 && t.x < right).map(t => t.y + t.h))
      const values = items.filter(t => !isLabel(t.key) && t.x >= label.x - slack * 4 && t.x < right && t.y >= floor - slack && t.y < bottom + label.h * 0.8)
      if (values.length)
        return values
    }
    return []
  }

  const [numbers, titles] = [valueOf(NUMBER), valueOf(TITLE)]
  const joined = joinNumber(numbers)
  const number = /\d/.test(joined) && joined.length <= 40 ? joined : ''
  const title = rowsOf(titles).map(row => row.map(t => t.text).join(' ')).join(' ').slice(0, 150).trim()
  return { number, title, area: areaOf([...(number ? numbers : []), ...(title ? titles : [])], sheet) }
}

/** 글자들을 감싼 자리 — 글자 폭은 높이로 어림한다(한글은 높이만큼, 그 밖은 0.6배) */
function areaOf(texts, sheet) {
  if (!texts.length)
    return null
  const wide = t => [...t.text].reduce((sum, ch) => sum + (ch > '\u1100' ? 1 : 0.6), 0) * t.h
  const pad = Math.max(...texts.map(t => t.h)) * 0.6
  const [width, height] = [sheet.x1 - sheet.x0, sheet.y1 - sheet.y0]
  const ratio = v => Math.min(1, Math.max(0, v))
  const x0 = ratio((Math.min(...texts.map(t => t.x)) - pad - sheet.x0) / width)
  const x1 = ratio((Math.max(...texts.map(t => t.x + wide(t))) + pad - sheet.x0) / width)
  const y0 = ratio((sheet.y1 - Math.max(...texts.map(t => t.y + t.h)) - pad) / height)
  const y1 = ratio((sheet.y1 - Math.min(...texts.map(t => t.y)) + pad) / height)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
