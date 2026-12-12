// Small orthographic mesh renderer. Camera-space depth orders faces, and
// rotating surface normals drive the light on the metal and snow.
const {cos,sin,PI}=Math
const TAU=2*PI
const radial=(n,r,y,x=0,z=0)=>Array.from({length:n},(_,i)=>[x+r*cos(i*TAU/n),y,z+r*sin(i*TAU/n)])
const random=i=>Math.abs(sin(i*12.361+22)*981.23)%1
function shade(color,k,glint=0) {
  const c=parseInt(color,16)
  const channel=shift=>Math.max(0,Math.min(255,Math.round(((c>>shift)&255)*k+glint)))
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`
}
function path(ctx,points,color) {
  ctx.beginPath()
  points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y))
  ctx.closePath()
  ctx.fillStyle=color
  ctx.fill()
}
function drawMesh(ctx,faces,X,Y,scale,angle,tilt,shine=false) {
  const rotate=([x,y,z])=>{
    const d=z*cos(angle)-x*sin(angle)
    return [x*cos(angle)+z*sin(angle),y*cos(tilt)-d*sin(tilt),d*cos(tilt)+y*sin(tilt)]
  }
  const visible=[]
  for(const [points,color,light,layer=0] of faces){
    const p=points.map(rotate)
    const [a,b,c]=p
    const u=b.map((v,i)=>v-a[i]),v=c.map((t,i)=>t-a[i])
    let nx=u[1]*v[2]-u[2]*v[1],ny=u[2]*v[0]-u[0]*v[2],nz=u[0]*v[1]-u[1]*v[0]
    const norm=Math.hypot(nx,ny,nz)
    if(!norm || Math.abs(nz)<.00001)continue
    const sign=Math.sign(nz)/norm
    nx*=sign;ny*=sign;nz*=sign
    const diff=Math.max(0,ny*.68-nx*.58+nz*.44)
    const spec=shine?110*Math.pow(Math.max(0,ny*.24-nx*.26+nz*.935),18):0
    const fill=shade(color,light??(.63+.55*diff),spec)
    visible.push({p:p.map(([x,y])=>[X+scale*x,Y-scale*y]),fill,depth:layer+p.reduce((s,t)=>s+t[2],0)/p.length})
  }
  for(const f of visible.sort((a,b)=>a.depth-b.depth)){
    path(ctx,f.p,f.fill)
    ctx.strokeStyle=f.fill;ctx.lineWidth=.55;ctx.stroke()
  }
}

function island(level) {
  const faces=[]
  function band(y,h,r,R,color,n=18,x=0,z=0) {
    const bottom=radial(n,r,y,x,z),top=radial(n,R,y+h,x,z)
    for(let i=0;i<n;i++) {
      const j=(i+1)%n
      faces.push([[bottom[i],bottom[j],top[j],top[i]],color])
    }
    faces.push([top,color])
  }
  band(-.36,.3,1.98,2.13,'465573',13)
  band(-.08,.14,2.15,2.03,'badef1',13)
  band(.05,.055,2.03,1.94,'e2f6ff',13)
  for(let i=0;i<12;i++){
    const a=TAU*i/12
    if(Math.abs(cos(a))<.42 && sin(a)>0)continue
    const x=1.55*cos(a),z=1.4*sin(a),h=.41+random(i)*.56
    band(.12,h*.52,h*.29,.011,'116277',7,x,z)
    band(.12+h*.16,h*.48,h*.265,.008,'b6dce7',7,x,z)
    band(.12+h*.42,h*.58,h*.20,.008,'e0f6ff',7,x,z)
  }
  const trim=level>=5?'efb34c':'d94136'
  band(.09,.17,.79,.72,'25375a')
  band(.26,.12,.72,.69,'9eb4cd')
  if(level===0) {
    band(.38,.25,.57,.53,'edf6ff')
    band(.63,.08,.56,.58,trim)
    return faces
  }
  const H=level===1?1.38:2.38
  for(let i=0;i<5;i++){
    const y=.38+H*i/5,r=.57-i*.046
    band(y,H/5,r,r-.046,i%2?trim:'f1f5f4')
    if(i%2===0)for(let k=0;k<4;k++) {
      const a=k*PI/2+.24
      const window=(h,t)=>[(r+.016-.046*h)*sin(t),y+h*H/5,(r+.016-.046*h)*cos(t)]
      faces.push([[window(.22,a-.105),window(.22,a+.105),window(.73,a+.105),window(.73,a-.105)],level>1?'ffd086':'284061',1])
    }
  }
  const y=.38+H
  band(y,.1,.4,.54,'1b3249')
  band(y+.1,.085,.54,.54,trim)
  if(level===1)return faces
  band(y+.19,.46,.32,.32,level>=3?'fff0aa':'f1b56c',10)
  for(let j=0;j<8;j++){
    const a=TAU*j/8
    band(y+.18,.48,.023,.023,'17283a',5,.33*cos(a),.33*sin(a))
    band(y+.18,.21,.012,.012,'244163',4,.51*cos(a),.51*sin(a))
  }
  band(y+.38,.02,.52,.52,'436182',12)
  // Open gallery, with no solid slab blocking the lantern.
  faces.pop()
  band(y+.66,.06,.465,.47,'253148')
  band(y+.72,.32,.47,.035,trim,12)
  band(y+1.04,.2,.03,.024,'f0b558',6)
  return faces
}

function sky(ctx,w,h,t,level) {
  const g=ctx.createLinearGradient(0,0,0,h)
  ;['#071536','#143f69','#427e99','#0c3956','#081d3e'].forEach((c,i)=>g.addColorStop([0,.44,.69,.70,1][i],c))
  ctx.fillStyle=g;ctx.fillRect(0,0,w,h)
  for(let i=0;i<86;i++){
    ctx.fillStyle='rgba(233,250,255,'+(.35+.3*random(i)+.21*sin(i+t))+')'
    ctx.fillRect(random(i)*w,random(i+97)*h*.59,1.6,1.6)
  }
  if(level>=4)for(let i=0;i<w;i+=3) {
    const y=h*(.26+.092*sin(i*.014+t*.35)+.035*sin(i*.033))
    const color=i<w*.62?'84,255,194':'153,126,255'
    const gradient=ctx.createLinearGradient(i,y-h*.28,i,y+h*.06)
    gradient.addColorStop(0,'rgba('+color+',0)')
    gradient.addColorStop(.8,'rgba('+color+','+(.32+.2*random(i))+')')
    gradient.addColorStop(1,'rgba('+color+',0)')
    ctx.fillStyle=gradient;ctx.fillRect(i,y-h*.28,3,.34*h)
  }
  for(let j=0;j<2;j++) {
    const y=h*(.65+j*.046)
    for(let i=-1;i<13;i++) {
      const x=w*(i+.24*j)/11,H=h*(.05+random(i+j*14)*.2),r=.185*w
      path(ctx,[[x-r,y],[x,y-H],[x+r,y]],j?'#214765':'#416182')
      path(ctx,[[x-r*.44,y-H*.56],[x,y-H],[x+r*.41,y-H*.59],[x+r*.14,y-H*.70],[x+r*.02,y-H*.62],[x-r*.1,y-H*.75]],j?'#6087a7':'#91aac5')
    }
  }
  for(let i=1;i<90;i++) {
    ctx.fillStyle='rgba(149,217,239,.18)'
    ctx.fillRect(random(i)*w+3*sin(i+t),h*(.72+random(i+27)*.27),w*(.02+.05*random(i+40)),1.2)
  }
}
function beacon(ctx,w,h,t,level,mesh,yaw) {
  sky(ctx,w,h,t,level)
  const x=w*.5, y=h*.797,s=Math.min(h*.18,w*.209)
  ctx.fillStyle='#061d3390'
  ctx.beginPath();ctx.ellipse(x,y+s*.25,2.24*s,.55*s,0,0,TAU);ctx.fill()
  const top=y-s*3.13
  if(level>=3) {
    const beam=ctx.createLinearGradient(x,top,x+w*.55,top)
    beam.addColorStop(0,'#ffec9faa');beam.addColorStop(1,'#ffeda700')
    const angle=Math.sin(t*.8)*h*.13
    path(ctx,[[x,top-5],[w,top+angle-h*.12],[w,top+angle+h*.12],[x,top+5]],beam)
  }
  drawMesh(ctx,mesh,x,y,s,yaw+.04*sin(t*.4),.18)
  if(level>=2) {
    const halo=ctx.createRadialGradient(x,top,0,x,top,s*.82)
    halo.addColorStop(0,'#fff9cbbb');halo.addColorStop(1,'#ffcb5400')
    ctx.fillStyle=halo;ctx.fillRect(x-s,top-s,s*2,s*2)
  }
  for(let i=0;i<56;i++){
    ctx.fillStyle=level===6?['#ffb541','#7fffd5','#ff8a86'][i%3]:'#ffffffad'
    const a=level===6?4:1.9
    ctx.fillRect(random(i+700)*w+6*sin(i+t),((random(3*i)+t*(.03+.04*random(i)))%1)*h,a,a)
  }
}

const star=Array.from({length:10},(_,i)=>{
  const a=i*PI/5,r=i%2?.32:.65
  return [sin(a)*r,cos(a)*r]
})
const icons={
  million:[[-.38,.29],[-.04,.59],[.19,.59],[.19,-.34],[.39,-.34],[.39,-.55],[-.35,-.55],[-.35,-.34],[-.1,-.34],[-.1,.24],[-.28,.11]],
  diamond:[[-.64,.17],[-.37,.48],[.37,.48],[.64,.17],[0,-.55]],
  fire:[[-.48,-.16],[-.42,.22],[-.26,.04],[-.02,.37],[.02,.66],[.35,.33],[.47,-.02],[.4,-.33],[.15,-.55],[-.15,-.55],[-.38,-.4]],
  crown:[[-.55,.29],[-.28,.05],[0,.55],[.28,.05],[.55,.29],[.44,-.38],[-.44,-.38]],
  star,
  winter:[[-.49,-.38],[-.24,-.05],[-.41,-.05],[-.17,.23],[-.29,.23],[0,.64],[.29,.23],[.17,.23],[.41,-.05],[.24,-.05],[.49,-.38],[.1,-.38],[.1,-.54],[-.1,-.54],[-.1,-.38]],
}
function medal(id,earned,angle) {
  const edge=earned?'f0ae44':'667f9b', gold=earned?'ffe39c':'acc1d9'
  const enamel=earned?({fire:'b44933',diamond:'1954ae',winter:'0a736b',star:'7f458f',crown:'53429b',million:'205776'})[id]:'334a68'
  const faces=[]
  const rim=(r,z)=>radial(36,r,z).map(([x,y,d])=>[x,d,y])
  const strip=(a,b,color)=>{
    for(let i=0;i<a.length;i++){
      const n=(i+1)%a.length
      faces.push([[a[i],a[n],b[n],b[i]],color])
    }
  }
  strip(rim(1,.105),rim(1,-.105),edge)
  for(const sign of [-1,1]){
    strip(rim(1,sign*.105),rim(.925,sign*.17),gold)
    strip(rim(.925,sign*.17),rim(.82,sign*.17),edge)
    strip(rim(.82,sign*.17),rim(.78,sign*.13),gold)
    const disk=rim(.78,sign*.13)
    for(let i=0;i<disk.length;i++)faces.push([[disk[i],disk[(i+1)%disk.length],[0,0,.13*sign]],enamel])
    if(sign*cos(angle)<0)continue
    const front=icons[id].map(([x,y])=>[x*sign,y,.22*sign])
    strip(front,front.map(([x,y])=>[x,y,.13*sign]),edge)
    const emboss=Math.abs(cos(angle))>.55?2:0
    faces.push([front,gold,.99,emboss])
    if(id==='diamond')faces.push([[[0,-.55,.223*sign],[-.27,.17,.223*sign],[.27,.17,.223*sign]],edge,1,emboss+.04])
  }
  return faces
}

export function paintMedal(canvas,id,earned,angle=-.19) {
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const w=canvas.width
  ctx.clearRect(0,0,w,w)
  drawMesh(ctx,medal(id,earned,angle),w/2,w/2,w*.46,angle,.1,true)
}

export function watchScene(canvas,level,animated) {
  const ctx=canvas.getContext('2d')
  if(!ctx)return ()=>{}
  let frame=0,visible=false,last=-Infinity,yaw=-.48,origin
  const mesh=island(level)
  function draw(time) {
    if(!visible || document.hidden)return
    if(time-last>=50){
      const w=canvas.clientWidth,h=canvas.clientHeight
      if(!w || !h)return
      const d=Math.min(1.65,devicePixelRatio||1)
      if(canvas.width!==Math.round(w*d) || canvas.height!==Math.round(h*d)){
        canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)
        ctx.setTransform(d,0,0,d,0,0)
      }
      beacon(ctx,w,h,animated?time/1000:0,level,mesh,yaw)
      last=time
    }
    if(animated)frame=requestAnimationFrame(draw)
  }
  function restart(){
    cancelAnimationFrame(frame);last=-Infinity
    frame=requestAnimationFrame(draw)
  }
  const observer=new IntersectionObserver(([e])=>{visible=e.isIntersecting;restart()})
  observer.observe(canvas)
  const resize=new ResizeObserver(restart)
  resize.observe(canvas)
  document.addEventListener('visibilitychange',restart)
  canvas.onpointerdown=e=>{origin=e.clientX;canvas.setPointerCapture(e.pointerId)}
  canvas.onpointermove=e=>{
    if(!canvas.hasPointerCapture(e.pointerId))return
    yaw+=(e.clientX-origin)*.014;origin=e.clientX;restart()
  }
  canvas.onkeydown=e=>{
    if(['ArrowRight','ArrowLeft'].includes(e.key)) {
      e.preventDefault();yaw+=e.key==='ArrowRight'?.2:-.2;restart()
    }
  }
  return ()=>{
    observer.disconnect();resize.disconnect()
    cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',restart)
  }
}
