<script lang="ts">
  import type {StageView} from '@nuit-one/stage/three';
  import type { TapKind } from '../../guitar/acoustics/body.js';
  import { type Instrument, inputs } from '../../guitar/acoustics/instrument.js';
  import { HIGH_HZ, LOW_HZ, type ResponseCurve } from '../../guitar/acoustics/measure.js';

  interface Props {
    view:StageView|'modes';
    instrument:Instrument;
    frequencies:number[];
    volume:number;
    waveWorker:()=>Worker;
    heard:TapKind|null;
  }
  const {view,instrument,frequencies,volume,waveWorker,heard}:Props=$props();
  let open=$state(false);
  let curves=$state.raw<ResponseCurve[]>([]);
  let failed=$state(false);
  let attempt=$state(0);
  const physical=inputs.shape;
  const labels={golpe:'Top', tambora:'Bridge',percussive:'Back'};
  const dash={golpe:'none',tambora:'8 4',percussive:'2 4'};
  const ticks=[LOW_HZ,200,350,500,HIGH_HZ];
  const bars=$derived(Object.entries(physical.bars_mm).filter(([key])=>
    (view==='braces'||view==='back') && key.startsWith('brace_back_')===(view==='back')));
  const path=(values:number[])=>values.map((db,i)=>
    (i?'L':'M')+(600*i/(values.length-1)).toFixed(1)+' '+Math.min(144,-3*db).toFixed(1)).join('');

  $effect(()=>{
    if(!open)return;
    const model=instrument;
    void attempt;
    curves=[];
    failed=false;
    let worker:Worker|undefined;
    // Let a range input settle. Closing the disclosure or editing the
    // instrument cancels the old response, including on the portable page.
    const start=setTimeout(()=>{
      try{
        worker=waveWorker();
        worker.onerror=()=>{ failed=true; worker?.terminate(); };
        worker.onmessage=({data}:MessageEvent<ResponseCurve[]>)=>{curves=data;worker?.terminate();};
        worker.postMessage({measure:true,instrument:model});
      }catch{
        failed=true;
        worker?.terminate();
      }
    },125);
    return ()=>{clearTimeout(start);worker?.terminate();};
  });
</script>

<details bind:open>
  <summary>Dimensions and tap response</summary>
  {#if open}
    <div class="split">
      <div>
        <h2>Reference geometry</h2>
        {#if bars.length}
          <table>
            <caption>Brace dimensions in millimetres. Height is at the crest.</caption>
            <thead><tr><th>Brace</th><th>Length</th><th>Width</th><th>Height</th></tr></thead>
            <tbody>
              {#each bars as [key,d] (key)}
                <tr><th scope="row">{key.slice(6).replaceAll('_',' ')}</th>
                  {#each d as value,i (i)}<td>{value}</td>{/each}
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <dl>
            <dt>Scale length</dt><dd>{inputs.preset.scale_length} mm</dd>
            <dt>Soundboard / back</dt><dd>{physical.top_mm} / {physical.back_mm} mm</dd>
            <dt>Sound hole</dt><dd>{physical.port_diameter_mm} mm</dd>
            <dt>Bridge footprint</dt><dd>{physical.bridge_area_mm2} mm²</dd>
            <dt>Saddle to tail</dt><dd>{physical.tail_mm} mm</dd>
            <dt>Estimated bridge mass</dt><dd>{inputs.body.mass_g.bridge.toFixed(1)} g</dd>
          </dl>
        {/if}
        <p>Dimensions come from the digital parts. The guitar hasn’t been built or measured.</p>
      </div>
      <div>
        <h2>Simulated taps</h2>
        <p>At this setup the cavity holds {volume.toFixed(2)} L. The first three coupled resonances are {frequencies[0].toFixed(1)}, {frequencies[1].toFixed(1)} and {frequencies[3].toFixed(1)} Hz. The bridge rocks at {frequencies[2].toFixed(1)} Hz.</p>
        {#if curves.length}
          <figure>
            <div class="plot">
              <div class="axis"><span>0 dB</span><span>−24</span><span>−48</span></div>
              <svg viewBox="0 0 600 144" preserveAspectRatio="none" role="img" aria-label="Three tap spectra from 50 to 650 hertz relative to the loudest peak">
                <path d="M0 0H600 M0 72H600 M0 144H600 M150 0V144 M300 0V144 M450 0V144" stroke="#ffffff24" fill="none"/>
                {#each curves as curve (curve.kind)}
                  <path d={path(curve.db)} class={curve.kind} fill="none" stroke="currentColor"
                    stroke-width={heard===curve.kind?2.5:1.6} stroke-dasharray={dash[curve.kind]}
                    opacity={heard===null||heard===curve.kind?1:.66} vector-effect="non-scaling-stroke"/>
                {/each}
              </svg>
            </div>
            <div class="x"><span class="unit">Hz</span>{#each ticks as tick (tick)}<span>{tick}</span>{/each}</div>
            <figcaption>
              {#each curves as {kind,peakHz} (kind)}
                <span class={kind}><svg viewBox="0 0 20 4" aria-hidden="true"><path d="M0 2H20" stroke="currentColor" stroke-dasharray={dash[kind]} stroke-width="2"/></svg>
                  {labels[kind]} {peakHz} Hz</span>
              {/each}
            </figcaption>
          </figure>
          <p>Each label gives the strongest frequency in this range. Levels share a reference at the loudest peak. The taps use 420 ms of synthesized audio.</p>
        {:else if failed}
          <p role="alert">The tap comparison couldn’t load. <button type="button" onclick={()=>attempt++}>Try again</button></p>
        {:else}
          <p role="status">Calculating the three taps…</p>
        {/if}
      </div>
    </div>
  {/if}
</details>

<style>
  details{font-size:.8125rem; color:var(--soft);}
  summary{cursor:pointer;color:var(--color-text-primary);font-weight:600;line-height:44px;}
  summary:hover {color:var(--lit);}
  :is(summary,button):focus-visible {outline:2px solid var(--lit);outline-offset:2px;}
  button{cursor:pointer; border:0; background:transparent; color:var(--lit); font:inherit; min-height:44px;}
  .split {display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:1.25rem 2rem;padding:.5rem 0 1rem;}
  .split > div{min-width:0;}
  h2{font:600 .9375rem/1.5 var(--font-sans);color:var(--color-text-primary);margin:0 0 .5rem;}
  dl{display:grid;grid-template-columns:minmax(0,1fr) auto;margin:0 0 .75rem;gap:.4rem 1rem;}
  dd{margin:0;text-align:right;color:var(--color-text-primary);}
  p{margin:0;max-width:73ch;}
  table{width:100%; border-collapse:collapse;margin-bottom:.75rem;}
  caption{text-align:left;padding-bottom:.5rem;}
  th,td{font-weight:400;border-bottom:var(--line);padding:.25rem 0;text-align:right;}
  th:first-child{text-align:left;text-transform:capitalize;}
  td,thead th{color:var(--color-text-primary);}
  figure{margin:1.25rem 0 .75rem;font-size:.75rem;}
  .plot{display:grid;grid-template-columns:2rem minmax(0,1fr);gap:.5rem;}
  .axis,figcaption{display:flex;justify-content:space-between;}
  .axis{flex-direction:column;text-align:right;margin:-.5rem 0;}
  .plot svg{display:block;width:100%;height:9rem;overflow:visible;}
  .x{position:relative;display:grid;grid-template-columns:1fr repeat(3,2fr) 1fr;margin:.5rem 0 0 2.5rem;text-align:center;}
  .x .unit{position:absolute;right:calc(100% + .5rem);}
  .x span:nth-child(2){text-align:left;}
  .x span:last-child{text-align:right;}
  figcaption{flex-wrap:wrap;justify-content:flex-start;gap:.375rem 1.25rem;margin-top:.875rem;}
  figcaption svg{display:inline-block;width:1.25rem;vertical-align:middle;}
  .golpe{color:var(--lit);} .tambora{color:var(--color-text-primary);} .percussive{color:var(--color-neon-violet-text,#a78bfa);}
  @media(max-width:760px){.split{grid-template-columns:minmax(0,1fr);} figcaption{column-gap:.75rem;}}
</style>
