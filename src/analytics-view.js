import './analytics.css'
import { today, validMonth } from './model.js'
import { escapeHtml as esc, refreshIcon } from './view-utils.js'

const labels = {
  turnover: 'Оборот', base: 'Основной товар', accessories: 'Аксессуары',
  services: 'Сервисы', serviceWork: 'Услуги', insurance: 'Страховки',
}
const tabs = { trend: 'Динамика', basket: 'Состав покупки', time: 'Время продаж', plan: 'План в чеках' }
const bands = ['До 30 тыс. ₽', 'От 30 до 60 тыс. ₽', 'От 60 до 100 тыс. ₽', 'От 100 тыс. ₽']
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const date = value => dateFormat.format(new Date(value + 'T00:00:00Z'))
const span = period => period.start === period.end ? String(period.end) : `${period.start}–${period.end}`
const finite = value => Number.isFinite(value)
const num = (x, digits = 0) => finite(x) ? x.toLocaleString('ru-RU', {
  minimumFractionDigits: digits, maximumFractionDigits: digits,
}).replace('-', '−') : '—'
const money = x => finite(x) ? num(x) + ' ₽' : '—'
const percent = x => finite(x) ? num(x * 100, 1) + '%' : '—'
const ratio = (x, y) => y > 0 && finite(x) ? x / y : null
const sign = x => x > 0 ? '+' : ''
const amount = (period, key) => period.withCore[key] + period.withoutCore[key]
const average = row => ratio(row.turnover, row.count)
const aside = (title, text) => `<div class="an-insight"><strong>${title}</strong><p>${text}</p></div>`
const note = text => `<p class="an-note">${text}</p>`
const card = (title, body) => `<article class="panel an-card"><h2>${title}</h2>${body}</article>`
const pair = (label, value) => `<div class="an-pair"><span>${label}</span><b>${value}</b></div>`
const option = (value, label, active) => `<option value="${value}"${active ? ' selected' : ''}>${label}</option>`

function choices(group, title, labels, selected) {
  return `<div class="an-choices" role="group" aria-label="${title}">${Object.entries(labels).map(([key, label]) =>
    `<button type="button" data-an-${group}="${key}" aria-pressed="${key === selected}">${label}</button>`).join('')}</div>`
}

function table(label, columns, rows) {
  return `<div class="an-scroll" tabindex="0" role="region" aria-label="${label}">
    <table class="an-table"><thead><tr>${columns.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(([name, ...values]) => `<tr><th scope="row">${name}</th>${
      values.map(v => `<td>${v}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

function meter(label, value, share) {
  return `<div class="an-meter"><div class="an-row"><span>${label}</span><b>${value}
    <small>${percent(share)}</small></b></div><div class="an-track" aria-hidden="true">
    <i style="width:${finite(share) ? 100 * share : 0}%"></i></div></div>`
}

function change(x, format = num) {
  if (!finite(x)) return '—'
  if (format(Math.abs(x)) === format(0)) return format(0)
  return `<span class="${x < 0 ? 'an-down' : 'an-up'}">${sign(x)}${format(x)}</span>`
}

function trendChart(start, end, key) {
  const max = Math.max(start ? amount(start, key) : 0, amount(end, key))
  const bar = row => `<div class="an-meter">
    <div class="an-row"><span>${span(row)}</span><strong>${money(amount(row, key))}</strong></div>
    <div class="an-track an-stack" aria-hidden="true">${[row.withCore[key], row.withoutCore[key]].map(value =>
      `<i style="width:${max ? value / max * 100 : 0}%"></i>`).join('')}</div></div>`
  const parts = [['С основным товаром', p => p.withCore[key]], ['Без основного товара', p => p.withoutCore[key]],
    ['Всего', p => amount(p, key)]]
  const headings = start ? ['Суммы, ₽', span(start), span(end), 'Разница'] : ['Состав', 'Сумма, ₽', 'Доля']
  const values = parts.map(([label, fn]) => start
    ? [label, num(fn(start)), num(fn(end)), change(fn(end) - fn(start))]
    : [label, num(fn(end)), percent(ratio(fn(end), amount(end, key)))])
  const total = amount(end, key)
  return `<article class="panel an-card">
    <div class="an-row"><h2>${labels[key]}</h2><strong class="an-total">${start
      ? change(total - amount(start, key), money) : money(total)}</strong></div>
    <div class="an-hero"><div>
      <div class="an-legend"><span>С основным товаром</span><span>Без основного товара</span></div>
      ${start ? bar(start) : ''}${bar(end)}</div>
      ${table('Продажи по составу чека', headings, values)}
    </div>${explainTrend(start, end, key)}</article>`
}

function explainTrend(start, end, key) {
  const total = amount(end, key)
  if (!start) {
    if (!total) return note('В категории пока нет продаж за выбранный период.')
    return note(`На чеки без основного товара пришлось ${percent(end.withoutCore[key] / total)} суммы категории.
      По документам нельзя определить, покупал ли тот же клиент основной товар отдельно.`)
  }
  const diff = total - amount(start, key)
  const withCore = end.withCore[key] - start.withCore[key]
  const other = end.withoutCore[key] - start.withoutCore[key]
  const lead = Math.abs(other) > Math.abs(withCore) ? 'без основного товара' : 'с основным товаром'
  const title = Math.abs(diff) < 0.005 ? 'Итог категории не изменился'
    : Math.abs(Math.abs(other) - Math.abs(withCore)) < 0.005 ? 'Обе группы изменились одинаково'
    : `Основной вклад в ${diff > 0 ? 'рост' : 'снижение'} дали чеки ${lead}`
  const text = key === 'accessories' && (end.large.count || start.large.count)
    ? `Среди чеков без основного товара сравним те, где аксессуары стоили от 10\u202f000 ₽.
      Количество ${start.large.count} → ${end.large.count}, сумма ${money(start.large.amount)} → ${money(end.large.amount)}.`
    : `С основным товаром ${money(start.withCore[key])} → ${money(end.withCore[key])}.
      Без основного товара ${money(start.withoutCore[key])} → ${money(end.withoutCore[key])}.`
  return aside(title, text)
}

function indicators(start, end, key, month) {
  const headings = start ? ['Показатель', span(start), span(end), 'Изменение'] : ['Показатель', span(end)]
  const row = (name, fn, format = num, mode = 'relative') => {
    const b = fn(end)
    if (!start) return [name, format(b)]
    const a = fn(start)
    let delta = '—'
    if (finite(a) && finite(b)) {
      if (mode === 'points') delta = change((b - a) * 100, x => num(x, 1) + ' п. п.')
      else if (mode === 'absolute') delta = num(b - a)
      else if (a > 0) delta = change(b / a - 1, percent)
    }
    return [name, format(a), format(b), delta]
  }
  const shop = [
    row('Чеков', p => p.count), row('Средний чек, ₽', average), row('Медиана, ₽', p => p.median),
    row('Оборот, ₽', p => p.turnover), row('Часы по графику', p => p.hours, x => num(x, 1), 'absolute'),
    row('Чеков за 10 ч', p => ratio(p.count * 10, p.hours), x => num(x, 2)),
  ]
  const detail = [
    row('С основным товаром', p => p.core.count),
    row(key === 'accessories' ? 'С аксессуарами' : 'С сервисами', p => ratio(p.core[key], p.core.count), percent, 'points'),
    row('Оба дополнения', p => ratio(p.core.both, p.core.count), percent, 'points'),
    row(labels[key] + ' на чек, ₽', p => ratio(p.withCore[key], p.core.count)),
    row('Все дополнения на чек, ₽', p => ratio(p.withCore.accessories + p.withCore.services, p.core.count)),
  ]
  const covered = row => row.bands.every((b, i) => !month.bands[i].count || b.count > 0)
  const adjusted = row => row.bands.reduce((sum, b, i) =>
    sum + (b.count ? b[key] / b.count * month.bands[i].count / month.core.count : 0), 0)
  const structure = start && month.core.count && covered(start) && covered(end)
    ? ` Если взять одинаковые доли ценовых групп за месяц, доля чеков с ${key === 'accessories' ? 'аксессуарами' : 'сервисами'}
      составит ${percent(adjusted(start))} → ${percent(adjusted(end))}.` : ''
  return `<div class="an-grid">
    ${card('Продажи магазина', table('Продажи магазина', headings, shop) +
      note(end.hours && (!start || start.hours) ? 'Часы продавцов по графику, без управляющего. Чеки учитываются по всему магазину.'
        : 'Для расчёта нагрузки нужен график со сменами всех продавцов.'))}
    ${card('Дополнения к основному товару', table('Покупки с основным товаром', headings, detail) +
      note('Суммы и доли рассчитаны на все чеки с основным товаром, включая покупки без дополнений.' + structure))}
  </div>`
}

function trendView(data, state) {
  const { weeks, month } = data
  const start = state.pair < 0 ? null : weeks[state.pair + 1]
  const end = weeks[state.pair] ?? month
  const options = weeks.slice(1).map((w, index) => option(index,
    `${span(w)} → ${span(weeks[index])}`, state.pair === index))
  return `<div class="an-controls">
    ${options.length ? `<label>Сравнение <select data-an-period>${options.join('')}
      ${option(-1, 'Весь период', state.pair === -1)}</select></label>` : note('Для сравнения недель нужны 14 завершённых дней.')}
    ${choices('category', 'Категория продаж', { accessories: labels.accessories, services: labels.services }, state.category)}
  </div><div aria-live="polite">${trendChart(start, end, state.category)}
  ${indicators(start, end, state.category, month)}</div>`
}

function basketView({ month, basket }, state) {
  const { core, withCore } = month
  if (!core.count) return card('Состав покупки', note('За эти даты нет чеков с основным товаром.'))
  const groups = [
    ['Без дополнений', core.bare], ['Только аксессуары', core.accessories - core.both],
    ['Только сервисы', core.services - core.both], ['Оба дополнения', core.both],
  ]
  const share = ratio(basket.combined, withCore.accessories + withCore.services)
  const types = groups.map(([name, count]) => meter(name, count, count / core.count)).join('') +
    note(`Каждый из ${core.count} чеков входит в одну группу. Страховка относится к сервисам.`) +
    (core.both ? aside('Аксессуары вместе с сервисами',
      `На ${core.both} из ${core.count} чеков приходится ${percent(share)} суммы дополнений к основному товару.`) : '')
  const prices = month.bands.map((b, i) => meter(bands[i], b.count ? `${b.bare} из ${b.count}` : 'Нет чеков', ratio(b.bare, b.count))).join('') +
    note('Группы определяет сумма основного товара в чеке. Верхняя граница каждого диапазона относится к следующей группе. ' +
      'Из чека нельзя узнать, предлагали ли дополнение.')
  const scenarios = ['accessories', 'services'].filter(k => basket[k] > 0)
  const what = scenarios.includes(state.what) ? state.what : scenarios[0]
  const calculator = core.bare && what ? `<article class="panel an-card an-scenario">
    <div class="an-row"><h2>Если добавить к покупке</h2>${choices('what', 'Дополнение для сценария',
      Object.fromEntries(scenarios.map(key => [key, key === 'services' ? 'Сервис' : 'Аксессуар'])), what)}</div>
    <div class="an-grid"><label>Чеков без дополнений · <b data-an-count></b> из ${core.bare}
      <input type="range" min="0" max="${core.bare}" step="1" value="${Math.min(state.units, core.bare)}" data-an-units></label>
      <output data-an-gain data-price="${basket[what]}" aria-live="polite"></output></div>
    ${note('К каждому выбранному чеку добавляем медианную сумму категории по чекам с основным товаром и этим дополнением. ' +
      'Сценарий показывает возможный прирост оборота при прочих равных. Фактический результат неизвестен.')}
    </article>` : note(core.bare ? 'Для сценария нужна хотя бы одна продажа дополнения с основным товаром.'
      : 'Все чеки с основным товаром уже содержат дополнения.')
  return `<div class="an-grid">${card('Что купили с основным товаром', types)}
    ${card('Покупки без дополнений', prices)}</div>${calculator}`
}

function timeView({ time, errors, month }, state) {
  const key = state.hourMetric
  const titles = { 0: 'До 10:00', 10: '10:00–13:00', 13: '13:00–16:00', 16: '16:00–19:00', 19: 'С 19:00' }
  const timed = time.groups.filter(g => g.start || g.count)
  const total = timed.reduce((v, g) => v + g[key], 0)
  const value = key === 'count' ? num : money
  const peak = Math.max(...timed.map(g => g[key]))
  const main = timed.filter(g => g[key] === peak).map(g => titles[g.start]).join(', ')
  const distribution = `<article class="panel an-card"><div class="an-row"><h2>Продажи по времени</h2>
    ${choices('hour', 'Показатель по времени', { turnover: 'Оборот', count: 'Чеки' }, key)}</div>
    ${total ? timed.map(g => meter(titles[g.start], value(g[key]), g[key] / total)).join('') +
      aside(main, `${key === 'count' ? 'Больше всего чеков' : 'Наибольший оборот'} за интервал · ${value(peak)}. Время документа может отличаться от начала консультации.`)
      : note('Для распределения продаж по часам нужны документы со временем.')}
    ${time.missing ? note(`Без времени · ${time.missing} из ${month.count}. Доли рассчитаны только по чекам со временем.`) : ''}
    </article>`
  let body
  if (errors.entries) {
    const item = errors.entries.find(e => e.hour === state.hour) ?? errors.entries[0]
    const diff = (item.historic - item.linear) * 100
    const comparison = Math.abs(diff) < 0.05 ? 'Ошибки практически равны' :
      `По истории ошибка ${diff > 0 ? 'выше' : 'ниже'} на ${num(Math.abs(diff), 1)} п. п.`
    body = `<label class="an-row an-hour">Время расчёта <select data-an-check>${errors.entries.map(e =>
      option(e.hour, e.hour + ':00', e === item)).join('')}</select></label>
      ${note(`Проверка за ${month.end - 6}–${month.end} число. Чем меньше ошибка, тем точнее прогноз.`)}
      ${pair('По прошедшему времени', percent(item.linear))}${pair('По истории продаж', percent(item.historic))}
      ${aside(comparison, `По истории прогноз был точнее в ${item.wins} из 7 дней. Одной недели для выбора метода мало.`)}
      <details class="an-help"><summary>Как сравниваем прогнозы</summary>
      ${note('Восстанавливаем оборот по времени документов с 10:00 до выбранного часа. Для прогноза к 21:00 делим его на долю прошедшей смены или на долю продаж к тому же часу за предыдущие 14 дней. ' +
        'Сумму абсолютных ошибок по семи дням делим на их фактический оборот до 21:00. Это проверка по истории, реальный прогноз «Пульса» не меняется.')}</details>`
  } else {
    body = note(errors.reason === 'short' ? 'Для проверки нужны 21 завершённый день в одном месяце.'
      : 'За последние 21 день нужны продажи со временем в каждой смене с 10:00 до 21:00, без возвратов и пропусков.')
  }
  return `<div class="an-grid">${distribution}${card('Ошибка прогноза к закрытию', body)}</div>`
}

function planView({ plan, month }, state) {
  const targets = plan.targets.filter(t => t.plan > 0)
  if (!targets.length) return card('План в чеках', note('В выгрузке нет положительных планов магазина.'))
  const rows = targets.map(t => {
    const left = Math.max(0, t.plan - t.fact)
    const needed = !left ? 0 : t.average > 0 ? Math.ceil(left / t.average) : null
    return [labels[t.key], num(left), num(t.average), num(needed)]
  })
  const overview = card('Остаток плана на 100%', table('Остаток по категориям', ['Категория', 'Остаток, ₽', 'Средняя, ₽', 'Чеков'], rows) +
    note(`На конец периода. Средняя сумма категории взята по чекам, где она есть. Цель в чеках округляем вверх. ` +
      'Чеки по строкам пересекаются. Услуги и страховки входят в сервисы.') +
    (targets.some(t => !t.average) ? note('Прочерк означает, что продаж для оценки пока нет.') : ''))
  const available = targets.filter(t => t.plan > t.fact && t.average > 0)
  const target = available.find(t => t.key === state.target) ?? available[0]
  const title = 'Сценарий по категории'
  let scenario
  if (!plan.days || !target) {
    scenario = card(title, note(!plan.days ? 'Месяц завершён. Показан итоговый остаток плана.'
      : targets.every(t => t.plan <= t.fact) ? 'Все доступные планы выполнены.'
      : 'Для расчёта нужна продажа категории с невыполненным планом.'))
  } else {
    scenario = `<article class="panel an-card an-scenario">
      <div class="an-row"><h2>${title}</h2><select aria-label="Категория плана" data-an-target>
      ${available.map(t => option(t.key, labels[t.key], t === target)).join('')}</select></div>
      ${note(`Чеков с этой категорией за период · ${target.count} из ${month.count}. Средняя сумма ${money(target.average)}.`)}
      <label class="an-slider">Средняя сумма в сценарии · <b data-an-mean></b>
        <input type="range" min="50" max="200" value="${state.factor}" step="5" data-an-factor></label>
      <div class="an-row"><span class="an-sub" data-an-factor-label></span>
        <button type="button" class="button" data-an-reset>Вернуть 100%</button></div>
      <output data-an-needed aria-live="polite"></output>
      ${target.count < 10 ? note('Меньше 10 чеков. Оценка чувствительна к единичным продажам.') : ''}
      ${note('Темп по графику продавцов за весь остаток месяца, без весов отдельных дней. Сценарий меняет только выбранную категорию и не влияет на планы и выплаты.')}
    </article>`
  }
  return `<div class="an-grid">${overview}${scenario}</div>`
}

function updateScenario(root, data) {
  const find = name => root.querySelector(`[data-an-${name}]`)
  const units = find('units')
  if (units) {
    const gain = find('gain')
    const count = Number(units.value)
    const price = Number(gain.dataset.price)
    find('count').textContent = count
    gain.innerHTML = `<strong>${count ? '+' : ''}${money(price * count)}</strong>${count} × ${money(price)}`
  }
  const factor = find('factor')
  if (factor) {
    const target = data.plan.targets.find(t => t.key === find('target').value)
    const average = target.average * (Number(factor.value) / 100)
    const needed = Math.ceil((target.plan - target.fact) / average)
    const previous = ratio(target.count * 10, data.month.hours)
    const next = ratio(needed * 10, data.plan.hours)
    find('mean').textContent = money(average)
    find('factor-label').textContent = factor.value + '% от прежней суммы'
    factor.setAttribute('aria-valuetext', factor.value + '%, ' + money(average))
    find('needed').innerHTML = `<strong>${num(needed)}</strong>Требуемое число чеков · осталось дней ${data.plan.days}
      ${finite(previous) && finite(next)
        ? pair('Чеков за 10 ч по графику', `${num(previous, 2)} → ${num(next, 2)}`)
        : note('Для сравнения темпа нужен график всех продавцов на обе части месяца.')}`
  }
}

function sourceInfo(data) {
  const { date: reportDate, latest, month } = data
  const to = reportDate.slice(0, 8) + String(month.end).padStart(2, '0')
  const fallback = latest !== reportDate
  const title = fallback ? `Сверено по ${date(to)} · отчёт от ${date(latest)} без полной сверки`
    : `Сверено по ${date(to)} · как считали`
  return `<details class="an-help an-source${fallback ? ' an-warning' : ''}"><summary>${title}</summary>
    ${fallback ? note(`Последний отчёт от ${date(latest)} не даёт сверенной разбивки по дням. Показаны данные того же магазина из предыдущей подходящей выгрузки.`) : ''}
    ${note(`Источник — отчёт от ${date(reportDate)}, версия ${data.revision}. Берём дни с начала месяца по последнюю дату с документами.
      День отчёта включаем только при загрузке после окончания смены в 21:00 МСК. Дней без положительных продаж · ${data.daysWithoutSales}.`)}
    ${note(`Чеки ККМ и реализации объединяем по документу, даже если его делят несколько продавцов.
      Исключено возвратов, смешанных и нулевых документов · ${data.excluded}. Для остатка плана учитываем суммы всех документов, включая возвраты.`)}
    ${note('График берём из текущей версии за выбранный месяц. Сравнение недель идёт от последней доступной даты назад, по семь дней.')}
    </details>`
}

function unavailable(data) {
  const reasons = {
    empty: 'В этом месяце ещё нет отчётов. Выберите другой месяц или сохраните выгрузку в разделе «План и факт».',
    partial: 'Первый день ещё не завершён. Загрузите отчёт после закрытия смены или выберите предыдущий месяц.',
    incomplete: 'Нет выгрузки, в которой чеки с датами сходятся с итогами магазина и продавцов. Нужен развёрнутый отчёт 1С со строкой «Итого».',
  }
  return `<div class="panel empty-state" role="status"><h2>Пока нет данных для анализа</h2>
    <p>${reasons[data.state] ?? reasons.incomplete}</p><a href="#report">План и факт</a></div>`
}

export function renderAnalytics(root, api) {
  const initial = today().slice(0, 7)
  root.innerHTML = `<header class="screen-head">
    <div><h1 class="section-heading" id="analytics-title">Аналитика</h1><p class="lede" data-an-title></p></div>
    <div class="an-row"><input type="month" aria-label="Месяц аналитики" placeholder="ГГГГ-ММ" value="${initial}" max="${initial}">
    <button class="icon-button" type="button" aria-label="Обновить аналитику" title="Обновить аналитику" data-an-refresh>${refreshIcon}</button></div>
    </header><div data-an-report></div>`
  const month = root.querySelector('input[type="month"]')
  const title = root.querySelector('[data-an-title]')
  const report = root.querySelector('[data-an-report]')
  const refresh = root.querySelector('[data-an-refresh]')
  const views = { trend: trendView, basket: basketView, time: timeView, plan: planView }
  const state = { tab: 'trend', category: 'accessories', pair: 0, what: 'accessories', units: 5,
    hour: 16, hourMetric: 'turnover', target: 'services', factor: 100 }
  let data, pending

  function draw(focus) {
    const body = report.querySelector('[data-an-body]')
    body.innerHTML = views[state.tab](data, state)
    updateScenario(body, data)
    if (focus) body.querySelector(focus)?.focus({ preventScroll: true })
  }

  report.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button || !data) return
    const { anTab, anCategory, anHour, anWhat, anReset } = button.dataset
    if (anTab) {
      state.tab = anTab
      for (const b of report.querySelectorAll('[data-an-tab]')) b.setAttribute('aria-pressed', String(b === button))
      draw()
    } else if (anReset !== undefined) {
      state.factor = 100
      report.querySelector('[data-an-factor]').value = '100'
      updateScenario(report, data)
    } else {
      if (anCategory) state.category = anCategory
      if (anHour) state.hourMetric = anHour
      if (anWhat) state.what = anWhat
      const attr = anCategory ? 'category' : anHour ? 'hour' : 'what'
      draw(`[data-an-${attr}][aria-pressed="true"]`)
    }
  })
  report.addEventListener('change', ({ target }) => {
    if (target.matches('[data-an-period]')) {
      state.pair = Number(target.value)
      draw('[data-an-period]')
    } else if (target.matches('[data-an-target]')) {
      state.target = target.value
      state.factor = 100
      draw('[data-an-target]')
    } else if (target.matches('[data-an-check]')) {
      state.hour = Number(target.value)
      draw('[data-an-check]')
    }
  })
  report.addEventListener('input', ({ target }) => {
    if (target.matches('[data-an-units]')) state.units = Number(target.value)
    else if (target.matches('[data-an-factor]')) state.factor = Number(target.value)
    else return
    updateScenario(report, data)
  })

  async function load() {
    pending?.abort()
    const controller = new AbortController()
    pending = controller
    data = null
    title.textContent = ''
    refresh.disabled = false
    month.max = today().slice(0, 7)
    // Text fallbacks for type=month do not apply the native format or max constraint.
    const formatted = validMonth(month.value)
    if (!formatted || month.value > month.max || !month.validity.valid) {
      month.setAttribute('aria-invalid', 'true')
      month.setAttribute('aria-describedby', 'an-month-error')
      const message = !formatted && month.type === 'text'
        ? 'Введите месяц в формате ГГГГ-ММ.'
        : 'Выберите текущий или прошедший месяц.'
      report.innerHTML = `<p class="status" id="an-month-error" role="status">${message}</p>`
      return
    }
    month.removeAttribute('aria-invalid')
    month.removeAttribute('aria-describedby')
    refresh.disabled = true
    report.innerHTML = '<p class="status" role="status">Сверяем продажи…</p>'
    try {
      const result = await api('/analytics?month=' + encodeURIComponent(month.value), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      })
      if (controller.signal.aborted) return
      if (result.state !== 'ready') {
        report.innerHTML = unavailable(result)
        return
      }
      data = result
      const { count, turnover } = result.month
      title.textContent = [result.store, 'Чеков за период ' + num(count), 'Оборот ' + money(turnover)].filter(Boolean).join(' · ')
      report.innerHTML = `${sourceInfo(data)}${choices('tab', 'Раздел аналитики', tabs, state.tab)}<div data-an-body></div>`
      draw()
    } catch (error) {
      if (controller.signal.aborted) return
      const message = error.status === 404 ? 'Для аналитики нужно обновить сервер УПРА.' : error.message
      report.innerHTML = `<p class="status status-error" role="alert">${esc(message)} Попробуйте обновить аналитику.</p>`
    } finally {
      if (!controller.signal.aborted) refresh.disabled = false
    }
  }
  month.addEventListener('change', () => {
    Object.assign(state, { pair: 0, units: 5, factor: 100 })
    void load()
  })
  refresh.onclick = load
  return load
}
