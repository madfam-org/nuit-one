<script lang="ts">
  import type {Hand,Network} from '$lib/synesthesia/contract.js';
  import type {Gesture} from '$lib/synesthesia/gesture.js';

  let {net,lang,g=$bindable(),from=$bindable(),hand}: {
    net:Network;lang:'en'|'es';g:Gesture;from:number;hand:Hand|null
  }=$props();
  const es=$derived(lang==='es');
  const gap=(port:number)=>net.ports[port].controls.distance_mm;
  const name=(port:number)=>net.ports[port].label[lang];
  const size=$derived(gap(0)-gap(net.ports.length-1));
  const x=(distance:number)=>100*(gap(0)-distance)/size;
  function duration(input:HTMLInputElement){
    const n=input.valueAsNumber;
    if(Number.isFinite(n))g.travel=Math.min(2400,Math.max(100,Math.round(n)));
    input.value=String(g.travel);
  }
  function choose(port:number){
    from=port;
    if(port===g.target)g.target=null;
  }
</script>

{#if hand}
  <div class="reading">
    <span>{name(hand.from)} {es?'a':'to'} {name(hand.to)} · {hand.ms} ms</span>
    <div class="rod" aria-hidden="true">
      <i class="knot" style:left={x(hand.fromMm)+'%'}></i>
      <i class="knot" style:left={x(hand.toMm)+'%'}></i>
      <i class="reach" style:left={x(hand.distanceMm)+'%'}></i>
    </div>
    <span class="gap">{es?'Antena':'Antenna gap'} <b>{hand.distanceMm.toFixed(2)} mm</b></span>
  </div>
{:else}
  <fieldset class="path">
    <legend>{es?'Recorrido de la mano':'Hand sweep'}</legend>
    <label>{es?'Inicio':'Start pitch'}
      <select value={from} onchange={e=>choose(Number(e.currentTarget.value))}>
        {#each net.ports as _,i}
          <option value={i}>{name(i)} · {gap(i).toFixed(1)} mm</option>
        {/each}
      </select>
    </label>
    <label>{es?'Destino':'End pitch'}
      <select value={g.target??-1} onchange={e=>{const i=Number(e.currentTarget.value);g.target=i<0?null:i}}>
        <option value={-1}>{es?'Tono fijo':'Fixed pitch'}</option>
        {#each net.ports as _,i}
          <option value={i} disabled={i===from}>{name(i)} · {gap(i).toFixed(1)} mm</option>
        {/each}
      </select>
    </label>
    <div class="sliders">
      <label>{es?'Duración':'Sweep duration'}
        <input type="range" min="100" max="2400" step="1" disabled={g.target===null}
          aria-valuetext={g.travel+(es?' milisegundos':' milliseconds')} bind:value={g.travel}/>
      </label>
      <label class="exact">
        <input type="number" inputmode="numeric" min="100" max="2400" step="1" disabled={g.target===null}
          aria-label={es?'Duración exacta en milisegundos':'Exact duration in milliseconds'}
          value={g.target===null?'':g.travel} placeholder="—"
          oninput={e=>{const el=e.currentTarget;if(el.value&&el.validity.valid)g.travel=el.valueAsNumber}}
          onblur={e=>duration(e.currentTarget)}
          onkeydown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
        <span>ms</span>
      </label>
    </div>
  </fieldset>
{/if}

<style>
  .reading,.path{color:var(--color-text-secondary);font-variant-numeric:tabular-nums;font-size:.82rem}
  .reading{border-top:1px solid var(--line);display:flex;align-items:center;gap:1.3rem;min-height:44px;padding:.5rem 1rem}
  .reading b{font-weight:500;color:var(--accent)}
  .rod{position:relative;flex:1;height:2px;background:var(--line)}
  .rod::after{content:"";position:absolute;left:calc(100% + 9px);bottom:-6px;width:2px;height:18px;background:var(--color-text-primary)}
  .rod i{position:absolute;top:50%;transform:translate(-50%,-50%)}
  .knot{width:1px;height:10px;background:var(--color-text-secondary)}
  .reach{width:10px;height:10px;border-radius:50%;background:var(--accent)}
  .gap{text-align:right;min-width:11.5rem}
  .path{display:grid;grid-template-columns:1fr 1fr minmax(15rem,1.5fr);gap:1rem;border:0;padding:0 0 .35rem;min-width:0;margin:1rem 0 0}
  legend{color:var(--color-text-primary);font-weight:600;font-size:.94rem;margin-bottom:.55rem}
  label{display:grid;gap:.22rem;min-width:0}
  select{border-radius:7px;border:1px solid var(--line);font-size:.9rem;color:var(--color-text-primary);background:var(--color-nuit-surface);padding:0 .68rem;cursor:pointer}
  select:hover{border-color:var(--color-text-secondary)}
  .sliders{display:grid;grid-template-columns:minmax(6.2rem,1fr) auto;gap:.7rem}
  .exact{display:flex;align-items:center;align-self:end;gap:.28rem}
  .exact input{width:5rem;cursor:text;padding-inline:.38rem;text-align:center;font:inherit;font-size:1rem;
    font-variant-numeric:tabular-nums;color:var(--accent);border-radius:7px;border:1px solid var(--line);
    background:var(--color-nuit-surface);caret-color:var(--accent)}
  .exact input:enabled:hover{border-color:var(--color-text-secondary)}
  .exact input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
  select,input{min-width:0;width:100%;height:44px}
  input{cursor:pointer;accent-color:var(--accent)}
  .path input:disabled{opacity:.52;cursor:default}
  @media(max-width:860px){
    .path{grid-template-columns:1fr 1fr;gap:.55rem .7rem}
    .sliders{grid-column:1/-1}
    .reading{display:grid;grid-template-columns:auto 1fr;gap:.62rem .35rem;padding:.5rem .75rem .75rem}
    .rod{grid-column:1/-1;grid-row:2;margin:.2rem .8rem .2rem .25rem}
    .gap{min-width:0}
  }
  @media(max-width:500px){
    select{font-size:.81rem;padding-left:.38rem}
    .reading{font-size:.76rem}
  }
  @media(max-width:395px){
    .path{grid-template-columns:1fr}
    .reading{display:flex;flex-wrap:wrap;justify-content:space-between}
    .rod{order:2;flex-basis:100%}
  }
</style>
