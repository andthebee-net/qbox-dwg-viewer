/**
 * 도면 글꼴 — 같이 배포하는 글꼴은 나눔고딕 하나다. 읽어 들이는 것과 별개로 '모르는 글꼴일 때 쓰는 글꼴'로도 정해야
 * 도면이 가리키는 글꼴(현장마다 다르다 — JCGothic · EP_R …)이 없을 때 글자가 '?' 로 나오지 않는다.
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { AcTrMTextRenderer } from '@mlightcad/three-renderer'

const FONT = 'nanumgothic'

/** 실패해도 도면은 열린다(글자만 깨진다) */
export async function loadFonts(manager) {
  try {
    await AcTrMTextRenderer.getInstance().setDefaultFonts([FONT])
    await manager.loadDefaultFonts([FONT])
  }
  catch (error) {
    console.warn('글꼴 준비 실패', error)
  }
}
