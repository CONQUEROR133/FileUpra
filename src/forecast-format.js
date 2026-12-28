const integer = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:0})
const decimal = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:1})
/** @param {Intl.DateTimeFormatOptions} options */
const dateFormat = options => new Intl.DateTimeFormat('ru-RU',{ timeZone:'UTC',...options })
const day = dateFormat({day:'numeric', month:'long'})
const dayShort = dateFormat({day:'numeric',month:'short'})
const week = dateFormat({weekday:'short'})
/** @param {number|null|undefined} n */
export const rub = n => n != null && Number.isFinite(n) ? integer.format(n)+'\u00a0₽' : '—'
/** @param {number|null|undefined} n */
export const pct = n => n != null && Number.isFinite(n) ? decimal.format(n)+'%' : '—'
/** @param {number} n */
export const signed = n => n>0?'+':n<0?'−':''
/** @param {string} iso */
export const formatDay = iso => day.format(new Date(iso))
/** @param {string} iso */
export const formatShort = iso => dayShort.format(new Date(iso))
/** @param {string} iso */
export const weekday = iso => week.format(new Date(iso))

const moscowTime = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})

/** @param {{workbook?: boolean, asOf: string, fraction: number, day: number, updatedAt?: string|null}} m */
export function reportCutoff(m) {
  if (m.workbook) return 'По '+formatShort(m.asOf)+' включительно'
  if (m.fraction===0) {
    if (m.day===1) return 'Начало месяца'
    const yesterday = new Date(Date.parse(m.asOf)-86400000)
    return 'По '+dayShort.format(yesterday)+' включительно'
  }
  const time=Date.parse(m.updatedAt ?? '')
  return formatShort(m.asOf)+(m.fraction<1 && Number.isFinite(time)?' · '+moscowTime.format(time)+' МСК':'')
}

/** @param {{deviation: number|null}} m */
export function paceLabel(m) {
  const n=m.deviation
  if (n==null) return 'Недостаточно данных'
  if (n===0) return 'По плану'
  return (n>0?'Выше плана на ':'Ниже плана на ')+rub(Math.abs(n))
}
