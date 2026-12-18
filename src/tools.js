import { escapeHtml as esc } from './view-utils.js'
import { changeView, qualityView } from './analysis-view.js'
import { today } from './model.js'

const fmt=v=>Number.isFinite(v)?v.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽':'—'
const stamp=v=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
export function historyPanel(container,api,refresh) {
  const panel=document.createElement('details')
  panel.className='extra'
  panel.innerHTML=`<summary>История и сравнение отчётов</summary><label>Месяц <input type="month" value="${today().slice(0,7)}"></label><button class="button button-quiet">Обновить</button><div data-list></div>`
  container.querySelector('.screen-head').after(panel)
  const list=panel.querySelector('[data-list]')
  const month=panel.querySelector('input')
  let id=0
  async function load(){
    const n=++id
    list.textContent='Загружаем…'
    try {
      const {list:rows}=await api('/history?month='+month.value)
      if(n!==id)return
      if(!rows.length){list.textContent='За этот месяц отчётов нет.';return}
      const opts=rows.map((r,i)=>`<option value="${i}">${r.date.split('-').reverse().join('.')} · версия ${r.revision}${r.quality?.state==='ready'?' · с чеками':''}</option>`).join('')
      list.innerHTML=`<div class="numbers"><label>Показать<select>${opts}</select></label><label>Сравнить с<select>${opts}</select></label></div><div data-result></div>`
      const [a,b]=list.querySelectorAll('select')
      b.selectedIndex=Math.max(0,rows.findIndex((r,i)=>i>0 && r.store===rows[0].store))
      const result=list.querySelector('[data-result]')
      function draw(){
        const r=rows[a.value],old=rows[b.value],current=rows.find(x=>x.date===r.date)
        const records=[{name:'Магазин',metrics:r.totals},...r.people]
        result.innerHTML=`<p>${esc(r.store)} · ${stamp(r.updated_at)} МСК</p>
        ${a.value!==b.value?changeView(r,old):''}
        <h2>Качество продаж за ${esc(r.date.split('-').reverse().join('.'))}</h2>
        ${qualityView(r.quality)}
        <div class="table-wrap" tabindex="0" role="region" aria-label="Сравнение продаж по загрузкам"><table class="data-table"><thead><tr><th>Факт</th><th>Оборот</th><th>Аксессуары</th><th>Сервисы</th></tr></thead><tbody>
        ${records.map((p,i)=>{
          const compare=i===0?old.totals:old.people.find(x=>x.name===p.name)?.metrics
          return `<tr><th>${esc(p.name)}</th>${['turnover','accessories','services'].map(k=>{
            const v=p.metrics?.[k]?.fact,prev=compare?.[k]?.fact
            return `<td>${fmt(v)}<br><small>${a.value!==b.value && old.store===r.store && [v,prev].every(Number.isFinite)?'Δ '+fmt(v-prev):''}</small></td>`
          }).join('')}</tr>`
        }).join('')}</tbody></table></div><p>Δ — разница между выбранными отчётами.</p>
        ${current!==r?'<button class="button button-quiet">Восстановить эту версию</button>':''}`
        const restore=result.querySelector('button')
        if(restore)restore.onclick=async()=>{
          if(!confirm('Сделать версию '+r.revision+' за '+r.date+' текущей? Предыдущая сохранится в истории.')) return
          restore.disabled=true
          try{
            await api('/restore',{method:'POST',data:{date:r.date,from:r.revision,revision:current.revision}})
            refresh()
            await load()
          }catch(e){alert(e.message);restore.disabled=false}
        }
      }
      a.onchange=b.onchange=draw
      draw()
    }catch(e){list.textContent=e.message}
  }
  panel.ontoggle=()=>{if(panel.open)load()}
  document.querySelector('#goals').addEventListener('click',e=>{
    if (!e.target.closest('[data-open-history]')) return
    month.value=today().slice(0,7)
    if (panel.open) void load()
    else panel.open=true
  })
  month.onchange=panel.querySelector('button').onclick=load
  return ()=>{if(panel.open)load()}
}
