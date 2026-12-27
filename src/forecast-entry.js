import { metrics } from './forecast-summary.js'

// Keep the existing overview in charge of fetching and refreshing one store report.
// The dialog is stable across refreshes. React owns only the element inside it.
export function setupForecast(root, getReport) {
  const dialog=root.querySelector('[data-forecast-dialog]')
  const title=dialog.querySelector('h2')
  const container=dialog.querySelector('#forecast')
  const status=dialog.querySelector('[data-forecast-status]')
  let pending
  let render
  let metric
  let outdated=false

  function notice(text) {
    status.hidden=!text
    if(status.textContent!==text) status.textContent=text
  }

  function showFreshness() {
    notice(outdated?'Не удалось обновить отчёт. Расчёт по последним загруженным данным.':'')
  }

  function setOutdated(value) {
    if (outdated===value) return
    outdated=value
    if (dialog.open && render) showFreshness()
  }

  function update() {
    if (!dialog.open) return
    const data=getReport()
    if (!data?.summary) return dialog.close()
    if (render) render(data,metric)
  }

  async function open(key) {
    if (!Object.hasOwn(metrics,key) || !getReport()?.summary) return
    metric=key
    title.textContent=metrics[key]
    if (!dialog.open) dialog.showModal()
    container.scrollTop=0
    if (render) {
      showFreshness()
      return update()
    }
    notice('Готовим прогноз…')
    try {
      pending ??= import('./forecast-view.jsx').then(module=>module.mountForecast(container))
      render=await pending
      showFreshness()
      update()
    } catch {
      pending=null
      notice('Не удалось загрузить расчёт. Проверьте соединение и обновите страницу.')
      const reload=document.createElement('button')
      reload.type='button'
      reload.className='button'
      reload.textContent='Обновить страницу'
      reload.addEventListener('click',()=>location.reload())
      status.append(reload)
    }
  }

  root.querySelector('[data-day]').addEventListener('click',event=>{
    const trigger=event.target.closest('[data-forecast]')
    if (trigger) void open(trigger.dataset.forecast)
  })
  dialog.addEventListener('click',event=>{
    if (event.target!==dialog) return
    const rect=dialog.getBoundingClientRect()
    if (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom)
      dialog.close()
  })
  dialog.addEventListener('close',()=>{
    // A refresh may have replaced the element that opened this dialog.
    if (root.hidden || dialog.open) return
    if (document.activeElement===document.body || dialog.contains(document.activeElement)) {
      const row=root.querySelector('[data-forecast="'+metric+'"]')
      const fallback=root.querySelector('[data-forecast], [data-open-brief]:not([hidden]), [data-status] a')
      const target=row??fallback
      target?.focus({preventScroll:true})
    }
  })
  return {open,update,setOutdated}
}
