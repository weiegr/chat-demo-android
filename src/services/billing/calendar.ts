export type Period = 'peak' | 'off'

/**
 * China Standard Time is UTC+8. Each pair is an inclusive MMDD range from the official notice.
 * These are published days off, not a workday calendar: even a make-up Saturday stays off-peak.
 * https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
 */
type CalendarYear = { source: string; daysOff: readonly (readonly [number, number])[] }
export const holidayYears: Partial<Record<number, CalendarYear>> = {
  2026: {
    // 国办发明电〔2025〕7号
    source: 'https://www.beijing.gov.cn/cs/gncs/zcwj/202603/t20260327_4568275.html',
    daysOff: [
      [101, 103],
      [215, 223],
      [404, 406],
      [501, 505],
      [619, 621],
      [925, 927],
      [1001, 1007],
    ],
  },
  2027: {
    // 国办发明电〔2026〕10号
    source: 'https://www.dxh.gov.cn/ZWGK/zc_zwgk/ZFWJ/TZGG/202611/t20261106_2875104.shtml',
    daysOff: [
      [101, 103],
      [205, 213],
      [403, 405],
      [501, 505],
      [609, 609],
      [915, 915],
      [1001, 1007],
    ],
  },
}

/** Missing timestamp or unverified calendar year is unknown, not a default off-peak charge. */
export const timeBand = (at?: number | null): Period | undefined => {
  if (typeof at !== 'number' || !Number.isSafeInteger(at)) {
    return
  }
  const beijing = new Date(at + 8 * 3600 * 1000)
  const year = holidayYears[beijing.getUTCFullYear()]
  if (!year) {
    return
  }
  const day = beijing.getUTCDay()
  const hour = beijing.getUTCHours()
  if (day === 0 || day === 6 || hour < 9 || (hour >= 12 && hour < 14) || hour >= 18) {
    return 'off'
  }
  const mmdd = (beijing.getUTCMonth() + 1) * 100 + beijing.getUTCDate()
  return year.daysOff.some(([from, through]) => mmdd >= from && mmdd <= through) ? 'off' : 'peak'
}
