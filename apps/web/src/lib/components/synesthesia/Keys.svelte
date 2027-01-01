<script lang="ts">

  import {onDestroy,tick,untrack} from 'svelte';
  import type {Network} from '$lib/synesthesia/contract.js';
  import {clamp,grid,isEvent,letterKeys,pageFor, playableName,rowKeys,shortName} from '$lib/synesthesia/keys.js';
import {measure} from '$lib/synesthesia/size.js';
  import Icon from './Icon.svelte';

  let {net,lang,current,disabled,play,lift,strength}:{
    net:Network;lang:'en'|'es';current:number;disabled:boolean;
    play:(i:number,key:string,velocity:number)=>void;lift:(key:string)=>void;strength:number
  }=$props();
  let element:HTMLDivElement;
  let width=$state(880);
  let first=$state(0);
  let focused=$state<number|null>(null);
  let pressed=$state<number[]>([]);
  const active=new Map<string,number>();
  const rows=$derived(grid(net));
  const neck=$derived(rows.length>0);
  const maxCols=$derived(neck?Math.max(...rows.map(r=>r.keys.length-1)):net.ports.length);
  const count=$derived(Math.min(maxCols,neck?
    clamp(Math.floor((width-52)/59),4,12):
    isEvent(net)?clamp(Math.floor(width/99),2,7)*2:clamp(Math.floor(width/60),5,15)));
  const offset=$derived(clamp(first,0,Math.max(0,maxCols-count)));
  const cols=$derived(Array.from({length:count},(_,i)=>i+offset));
  const group=$derived(Math.max(0,rows.findIndex(r=>r.keys.includes(current))));
  const visible=$derived(neck?rows.map(r=>[r.keys[0],...cols.map(j=>r.keys[j+1]??-1)]):[cols]);
  const flat=$derived(visible.flat().filter(i=>i>=0));
  const tab=$derived(focused!==null&&flat.includes(focused)?focused:flat.includes(current)?current:flat[0]);
  const hit=$derived(isEvent(net));
  const language=$derived(lang==='es');
  const single=$derived(neck?net.ports.some(p=>p.label.en.includes('fret'))?language?'Trastes':'Frets':language?'Posiciones':'Positions':language?'Gestos':'Gestures');
  const pageBy=$derived(neck?Math.max(1,count-1):count);
  const mobile=$derived(width<580);
  $effect(()=>{
    const i=current,n=count;
    if(untrack(()=>!flat.includes(i))){
      first=pageFor(net,i,n);
    }
  });

  function up(key:string){
    if(!active.has(key))return;
    active.delete(key);
    pressed=[...active.values()];
    lift(key);
  }
  function allUp(){
    for(const key of active.keys())up(key);
  }
  function down(i:number,key:string,pressure=0){
    if(disabled||i<0||i>=net.ports.length||active.get(key)===i)return;
    up(key);
    active.set(key,i);
    pressed=[...active.values()];
    play(i,key,pressure>0?clamp(pressure*1.24,.08,1):strength);
  }
  function penPressure(event:PointerEvent){
    return event.pointerType==='pen'?event.pressure:0;
  }
  function start(event:PointerEvent,i:number){
    if(event.button!==0||disabled)return;
    const target=event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    down(i,'p'+event.pointerId,penPressure(event));
  }
  function drag(event:PointerEvent){
    const key='p'+event.pointerId;
    if(!active.has(key)||!element)return;
    const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-port]');
    if(target&&element.contains(target))down(Number(target.dataset.port),key,penPressure(event));
  }
  function keydown(event:KeyboardEvent){
    const el=event.target as HTMLElement;
    if(disabled||event.metaKey||event.ctrlKey||event.altKey||event.isComposing||
      el?.closest?.('input,textarea,select,dialog,[contenteditable=true]'))return;
    const k=event.key.toLowerCase();
    const key='k'+event.code;
    const advance=['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key);
    if(advance&&el?.dataset?.port!==undefined&&element.contains(el)){
      event.preventDefault();void moveFocus(Number(el.dataset.port),event.key);return;
    }
    const digit=Number(k);
    const j=letterKeys.indexOf(k);
    let port=-1;
    if(neck&&digit>=1&&digit<=rows.length)port=rows[digit-1].keys[0];
    else if(j>=0)port=visible[group]?.[j]??-1;
    else if(!neck&&rowKeys[0].includes(k))port=visible[0][10+rowKeys[0].indexOf(k)]??-1;
    if(port>=0){event.preventDefault();if(!event.repeat)down(port,key);}
  }
  async function moveFocus(i:number,dir:string){
    const r=neck?rows.findIndex(s=>s.keys.includes(i)):0;
    const full=neck?rows[r].keys:net.ports.map((_,j)=>j);
    const at=full.indexOf(i);
    const delta=dir==='ArrowLeft'?-1:dir==='ArrowRight'?1:0;
    const v=dir==='ArrowUp'?-1:dir==='ArrowDown'?1:0;
    const dest=neck?rows[clamp(r+v,0,rows.length-1)].keys:full;
    const col=dir==='Home'?0:dir==='End'?dest.length-1:clamp(at+delta+(neck?0:v*Math.ceil(count/2)),0,dest.length-1);
    const target=dest[col];
    const pos=col-(neck?1:0);
    if(pos<offset)first=Math.max(0,pos);
    if(pos>=offset+count)first=pos-count+1;
    focused=target;
    await tick();
    element.querySelector<HTMLElement>(`[data-port="${target}"]`)?.focus();
  }
  function tap(event:MouseEvent,i:number){
    if(event.detail)return;
    const key='activate'+i;
    down(i,key);up(key);
  }
  onDestroy(allUp);
</script>

<svelte:window onkeydown={keydown} onkeyup={(e)=>up('k'+e.code)} onblur={allUp}
  onpointerup={(e)=>up('p'+e.pointerId)} onpointermove={drag} onpointercancel={(e)=>up('p'+e.pointerId)} />

<div class="instrument" bind:this={element} use:measure={w=>width=w}>
  <div class="range">
    <p>
      {#if neck}
        {mobile?(language?'Toca o desliza':'Tap or sweep'):(language?'Pulsa una cuerda o desliza sobre varias':'Pluck a string or sweep across several')}
      {:else}
        {hit?(language?'Toca un gesto':'Tap a gesture'):(language?'Toca una nota':'Play a note')}
      {/if}
      {#if !mobile}<span>{neck?(language?'Teclas 1–'+Math.min(9,rows.length)+' al aire':'Keys 1–'+Math.min(9,rows.length)+' play open strings'):'A S D F G H J K L'}</span>{/if}
    </p>
    {#if count<maxCols}
      <div class="pages">
        <button type="button" aria-label={language?'Anterior':'Previous range'} disabled={offset<=0} onclick={()=>first=Math.max(0,offset-pageBy)}><Icon name="left" size={16}/></button>
        <span>{single} {offset+1}–{offset+count}</span>
        <button type="button" aria-label={language?'Siguiente':'Next range'} disabled={offset+count>=maxCols} onclick={()=>first=Math.min(maxCols-count,offset+pageBy)}><Icon name="right" size={16}/></button>
      </div>
    {/if}
  </div>

  {#if neck}
    <div class="board" style:--count={count}>
      <div class="gauge" aria-hidden="true"><span>{language?'Libre':'Open'}</span>{#each cols as c}<span>{c+1}</span>{/each}</div>
      {#each visible as row,k}
        <div class="string" class:active={row.includes(current)} style:--wire={(1.1+2.8*k/Math.max(1,visible.length-1))+'px'}>
          {#each row as i,j}
            {#if i<0}<div class="silent"></div>
            {:else}
              <button type="button" data-port={i} {disabled} class:open={j===0} class:chosen={current===i}
                class:sounding={pressed.includes(i)} aria-label={playableName(net.ports[i],lang)}
                tabindex={i===tab?0:-1} onfocus={()=>focused=i} onpointerdown={(e)=>start(e,i)} onclick={(e)=>tap(e,i)}>
                {#if j===0}<b>{shortName(net,i,lang)}</b>
                {:else if current===i||pressed.includes(i)}<b>{shortName(net,i,lang)}</b>
                {:else if [3,5,7,9,12,15,17,19,21,24].includes(offset+j)&&k===Math.floor((visible.length-1)/2)}<i></i>
                {/if}
              </button>
            {/if}
          {/each}
        </div>
      {/each}
    </div>
  {:else}
    <div class="keyboard" class:hit style:--count={hit?Math.ceil(count/2):count}>
      {#each cols as i,j}
        <button type="button" data-port={i} {disabled} aria-label={playableName(net.ports[i],lang)}
          class:chosen={current===i} class:sounding={pressed.includes(i)}
          class:sharp={!hit&&[1,3,6,8,10].includes(net.ports[i].note%12)}
          tabindex={i===tab?0:-1} onfocus={()=>focused=i} onpointerdown={(e)=>start(e,i)} onclick={(e)=>tap(e,i)}>
          <b>{shortName(net,i,lang)}</b>
          {#if !mobile}<small>{(letterKeys+rowKeys[0])[j]?.toUpperCase()??''}</small>{/if}
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .instrument { min-width:0; color:var(--color-text-primary); }
  .range, .pages, .range p {display:flex;align-items:center}
  .range { min-height:48px; gap:.55rem; justify-content:space-between; }
  .range p {margin:0;gap:1.3rem;font-size:.875rem;font-weight:550}
  .range p span,.pages {font-size:.8125rem;font-weight:400;color:var(--color-text-secondary)}
  .pages {font-variant-numeric:tabular-nums;white-space:nowrap;gap:.3rem;}
  button{cursor:pointer;border:none;background:transparent;color:inherit;padding:0;display:grid;place-items:center;touch-action:manipulation}
  button:disabled{opacity:.42;cursor:default}
  .pages button {width:44px; height:44px;border-radius:8px;}
  .pages button:enabled:hover{background:var(--color-nuit-elevated);color:var(--color-neon-cyan)}
  .board {position:relative;background:linear-gradient(100deg,#342623 0%,#211b1c 40%,#332724 100%);border:1px solid #44404a;border-radius:12px;overflow:hidden}
  .board:before{content:'';position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(178deg,transparent 0 1px,#ffcf8c08 1.5px,transparent 2.5px 6px);}
  .gauge,.string {display:grid;grid-template-columns:3.4rem repeat(var(--count),minmax(0,1fr));position:relative}
  .gauge {color:#bcb2ae;font-size:.75rem;line-height:1.35rem;font-variant-numeric:tabular-nums;text-align:center;background:#130f11a8;}
  .string button {height:clamp(34px,4.62vh,49px);position:relative;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;}
  .string:before {content:'';position:absolute;inset:50% 0 auto 3.4rem;height:var(--wire);transform:translateY(-50%);background:linear-gradient(#f5eae0,#90766b);box-shadow:0 2px 3px #120e10;}
  .string.active:before {background:linear-gradient(var(--color-text-primary),var(--color-neon-cyan));box-shadow:0 2px 8px #00f5ff45;}
  .string button:after {content:'';position:absolute;inset:0 0 0 auto;width:3px;background:linear-gradient(90deg,#655962,#b2a7a9,#7d7279);pointer-events:none}
  .string button:last-child:after{display:none}
  .string button.open:after{background:#e5d8be;width:5px}
  .string button.open,.silent {background:#141318d1;}
  .string button b {position:relative;min-width:30px;height:29px;line-height:29px;padding:0 5px;pointer-events:none;border-radius:9999px;font-size:.8125rem;font-weight:650;}
  .string button.open b {color:var(--color-text-primary);border-radius:4px;}
  .string button i {position:absolute;width:6px;height:6px;top:calc(100% - 3px);background:#c6b6a5;border-radius:50%;pointer-events:none}
  .string button.chosen b,.string button.open.chosen b,.string button.sounding b{color:var(--color-nuit-base);background:var(--color-neon-cyan)}
  .string button.sounding b,.keyboard button.sounding{background:white;box-shadow:0 2px 16px #00f5ff8a}
  .string button:focus-visible,.keyboard button:focus-visible{outline-offset:-3px;z-index:1}
  @media (hover:hover){.string button:enabled:hover,.keyboard button:enabled:hover{background:#00f5ff20}}
  .keyboard {display:grid;grid-template-columns:repeat(var(--count),minmax(0,1fr));gap:3px;}
  .keyboard button{position:relative;align-content:end;gap:.75rem;height:clamp(112px,20vh,180px);border:1px solid #ffffff2e;background:color-mix(in srgb,var(--color-nuit-elevated),var(--color-text-primary) 6%);border-radius:4px 4px 8px 8px;padding:.75rem .15rem;user-select:none;touch-action:none;-webkit-touch-callout:none;}
  .keyboard button.sharp{height:76%;background:#0b0a10;}
  .keyboard button b {font-size:.875rem;font-weight:600}
  .keyboard button small{font-family:var(--font-mono);font-size:.8125rem;color:var(--color-text-secondary)}
  .keyboard button.chosen,.keyboard button.sounding{border-color:var(--color-neon-cyan);color:var(--color-neon-cyan);background:color-mix(in srgb,var(--color-nuit-elevated),var(--color-neon-cyan) 12%);}
  .keyboard.hit {gap:6px}
  .keyboard.hit button{height:clamp(75px,11.5vh,121px);align-content:center;gap:.25rem;border-radius:12px;overflow-wrap:anywhere;}
  @container room (max-width:580px) {
    /* Keep the note names clear of the phone navigation. Accidentals
       retain their shorter shape and percussion keeps its two rows. */
    .keyboard:not(.hit) button{align-content:center}
    .keyboard:not(.hit) button:not(.sharp){height:clamp(60px,calc(100svh - 670px),min(13svh,144px))}
  }
  @media (max-width:650px) {
    .string,.gauge{grid-template-columns:2.85rem repeat(var(--count),minmax(0,1fr))}
    .string:before{left:2.85rem}
    .range p,.pages {font-size:.78rem}
    .pages {gap:0}
    .range {gap:0}
    .keyboard button b{font-size:.78rem}
    .string button{height:clamp(35px,5.1dvh,47px)}
  }
  @media (any-pointer:coarse),(max-width:767px){.string button{min-height:44px}}
</style>
