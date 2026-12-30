<script lang="ts">

  import {limit,type Take} from '$lib/synesthesia/capture.js';
  import {audible,formatTime,rateLabel,rates} from '$lib/synesthesia/inspection.js';
  import {clamp,playableName} from '$lib/synesthesia/keys.js';
import {measure} from '$lib/synesthesia/size.js';
  import Icon from './Icon.svelte';

  let {sample,hz,history,lang,frame,speed,running,pick,go,setSpeed,seek}:{
    sample:Take;hz:number;history:Take[];lang:'en'|'es';frame:number;speed:number;running:boolean;
    pick:(id:number)=>void;go:()=>void;setSpeed:(speed:number)=>void;seek:(frame:number)=>void
  }=$props();
  const es=$derived(lang==='es');
  const end=$derived(limit(sample));
  const time=$derived(formatTime(sample,frame));
  const step=$derived(Math.max(1,Math.round(sample.voice.c.rate/hz)));
  const start=$derived(frame>=end?0:frame);
  const next=$derived(running?(es?'Pausa':'Pause'):
    start===0?(es?'Repetir':'Replay'):(es?'Continuar':'Resume'));
  const slow=$derived(!audible(speed));
  let strip=$state<HTMLCanvasElement>();
  let width=$state(0);
  function nudge(delta:number){seek(clamp(frame+delta,0,end))}
  function key(e:KeyboardEvent){
    if(e.key==='PageUp'||e.key==='PageDown'){
      e.preventDefault();nudge(e.key==='PageUp'?step:-step);
    }
  }
  // The whole envelope is constant while inspecting. Seeking moves only the cursor.
  $effect(()=>{
    if(!strip||!width)return;
    const c=strip.getContext('2d');
    if(!c)return;
    const n=end+1;
    strip.width=width*2;strip.height=80;
    c.strokeStyle='#a6bed6';c.lineWidth=1.4;
    c.beginPath();
    for(let x=0;x<width;x++){
      const a=Math.floor(n*x/width),b=Math.max(a+1,Math.floor(n*(x+1)/width));
      let lo=0,hi=0;
      for(let j=a;j<b;j++){lo=Math.min(lo,sample.mid[j]);hi=Math.max(hi,sample.mid[j])}
      const scale=37/Math.max(.001,sample.peak);
      c.moveTo(2*x,39-hi*scale);c.lineTo(2*x,41-lo*scale);
    }
    c.stroke();
  });
</script>

<div class="transport">
  <div class="controls">
    <button class="again" disabled={!end} onclick={go}>
      <Icon name={running?'pause':'play'} size={16}/>{next}
    </button>
    <select aria-label={es?'Velocidad':'Replay speed'} value={speed} onchange={e=>setSpeed(Number(e.currentTarget.value))}>
      {#each rates as rate}
        <option value={rate}>{rateLabel(rate)}</option>
      {/each}
    </select>
    {#if history.length>1}
      <select class="history" aria-label={es?'Gestos recientes':'Recent gestures'} value={sample.id} onchange={e=>pick(Number(e.currentTarget.value))}>
        {#each history as take}
          {@const path=take.voice.c.phrase?.field}
          <option value={take.id}>#{take.id} · {playableName(take.voice.port,lang)}{#if path} {es?'a':'to'} {playableName(take.voice.net.ports[path.to],lang)} · {path.ms} ms{/if}</option>
        {/each}
      </select>
    {/if}
    <div class="step">
      <button disabled={frame<=0} aria-label={es?'Una muestra atrás':'Previous sample'} onclick={()=>nudge(-1)}><Icon name="left"/></button>
      <span>{time}</span>
      <button disabled={frame>=end} aria-label={es?'Una muestra adelante':'Next sample'} onclick={()=>nudge(1)}><Icon name="right"/></button>
    </div>
  </div>

  <div class="rail" style:--position={100*frame/Math.max(end,1)+'%'}>
    <canvas aria-hidden="true" bind:this={strip} use:measure={w=>width=w}></canvas>
    <div class="past"></div>
    <input aria-label={es?'Instante del gesto':'Gesture position'} aria-valuetext={time} type="range" min="0" max={end} step="1" value={frame}
      onkeydown={key} oninput={e=>seek(e.currentTarget.valueAsNumber)}/>
  </div>
  <div class="legend">
    <button disabled={frame===0} onclick={()=>seek(0)}><Icon name="rewind" size={14}/>{es?'Inicio':'Start'}</button>
    {#if slow}<span>{es?'Sólo imagen a esta velocidad':'Visual only at this speed'}</span>
    {:else if speed<1}<span>{es?'El tono suena más grave':'Audio plays at a lower pitch'}</span>
    {:else}<span>{es?'Sonido original del gesto':'Original gesture speed'}</span>{/if}
    <span>{formatTime(sample,end)}</span>
  </div>
</div>
<style>
  .transport{border-top:1px solid #ffffff21;padding:.75rem 1rem .35rem;background:#0e0e16}
  .controls,.step,.legend,button{display:flex;align-items:center;gap:.4rem;}
  .controls{gap:.5rem;flex-wrap:wrap;font-size:.875rem;}
  .step{margin-left:auto;gap:0;}
  .step span{font:.82rem var(--font-mono);text-align:center;min-width:6.6rem;font-variant-numeric:tabular-nums;}
  button,select{min-height:44px;min-width:44px;color:var(--color-text-primary);border-radius:8px;border:1px solid #ffffff2b;justify-content:center;background:none;cursor:pointer;}
  button:disabled{opacity:.46;cursor:default;}
  button:enabled:hover{background:#ffffff10}
  .again{min-width:7rem;color:var(--accent);border-color:#00f5ff75;font-weight:550}
  .step button,.legend button{border-color:transparent;}
  select{padding:0 .55rem;background:var(--color-nuit-surface);max-width:100%;}
  .history{max-width:36%;}
  .rail{height:44px;position:relative;margin-top:.65rem;overflow:hidden;}
  canvas,.past,input{display:block;position:absolute;inset:0;height:100%;width:100%;}
  .past{width:var(--position);border-right:2px solid var(--accent);background:#20f3ff14;pointer-events:none;}
  input{cursor:ew-resize;margin:0;background:transparent;appearance:none;touch-action:pan-y;}
  input::-webkit-slider-thumb{appearance:none;width:10px;height:44px;background:transparent;}
  input::-moz-range-thumb{width:10px;height:44px;background:transparent;border:0;}
  input:focus-visible{outline-offset:-2px;}
  .legend{font-size:.79rem;color:var(--color-text-secondary);justify-content:space-between;gap:1rem;font-variant-numeric:tabular-nums;}
  .legend span:last-child{white-space:nowrap;}
  @container room (max-width:690px){
    .controls{display:grid;grid-template-columns:auto auto 1fr;gap:.15rem;}
    .step{grid-column:2/-1;grid-row:2}
    .controls:has(.history) .step{grid-column:1/-1;justify-content:space-between;margin:0;}
    .history{max-width:100%;min-width:0;}
    .legend{font-size:.75rem;gap:.55rem;}
    .legend span{text-align:center;}
    .transport{padding:.55rem .6rem .15rem}
    .controls:not(:has(.history)){grid-template-columns:auto 1fr auto}
    .controls:not(:has(.history)) .step{grid-row:1;grid-column:3}
    .again{min-width:0;padding:0 .6rem}
    select{padding:0 .23rem;}
  }
  @container room (max-width:397px){
    .controls:not(:has(.history)){grid-template-columns:auto 1fr;}
    .controls:not(:has(.history)) .step{grid-row:2;grid-column:1/-1;justify-content:space-between;margin:0;}
  }
</style>
