<script lang="ts">
  import type { GuitarPerformance } from '@nuit-one/shared';
  import { hasWebGL2, type PackLoaderOptions } from '@nuit-one/stage';
  import type { StageView } from '@nuit-one/stage/three';
  import { onMount } from 'svelte';
  import type { TapKind } from '../../guitar/acoustics/body.js';
  import { baseSetup, type Instrument, inputs } from '../../guitar/acoustics/instrument.js';
  import { solveBody } from '../../guitar/acoustics/plate.js';
  import { toStageEvents } from '../../guitar/stage-events.js';
  import { CLASSICAL_GUITAR_PROVENANCE_URL, CLASSICAL_GUITAR_TWIN_URL } from '../../guitar/twin.js';
  import GuitarMeasurements from './GuitarMeasurements.svelte';
  import GuitarPlan from './GuitarPlan.svelte';
  import PlateMap from './PlateMap.svelte';

  interface Props {
    view: View;
    instrument:Instrument;
    waveWorker:()=>Worker;
    sheet:GuitarPerformance;
    at:number;
    running:boolean;
    speed:number;
    loader?:PackLoaderOptions;
    ontap:(kind:TapKind)=>void;
  }
  let {view=$bindable(),instrument,waveWorker,sheet,at,running,speed,loader,ontap}:Props=$props();
  const setup=$derived(instrument.setup);
  let heard=$state<TapKind|null>(null);
  type View=Exclude<StageView,'neck'>|'modes';
  const views:readonly [View,string][]=[['guitar','Guitar'],['braces','Bracing'],['back','Back'],['modes','Modes']];
  const names=['Air and wood','Main body','Rocking','Upper body'];
  const taps:readonly [TapKind,string][]=[['golpe','Tap top'],['tambora','Tap bridge'],['percussive','Tap back']];
  let choice=$state(0);
  let moving=$state(false);
  let tilt=$state(29);
  let reduced=$state(false);
  let error=$state(false);
  let loaded=$state(false);
  let supported=$state(false);
  let module=$state.raw<Promise<typeof import('../stage/TwinStage.svelte')>|null>(null);
  const events=$derived(toStageEvents(sheet));
  const frame=$derived(view==='modes'?'guitar':view);
  const inside=$derived(view==='braces'||view==='back');
  const showStage=$derived(loaded && !reduced && supported && !error);
  const physics=$derived(solveBody(setup));
  const modes=$derived([physics.common[0],physics.common[1],physics.roll[0],physics.common[2]]);
  const changed=$derived(setup.depthMm!==baseSetup.depthMm || setup.holeMm!==baseSetup.holeMm ||
      setup.plateMm!==baseSetup.plateMm || setup.bridgePercent!==100 || setup.fanPercent!==100);
  const sheetName=$derived(view==='braces'?'Underside of the top':view==='back'?'Inside the back':'Classical guitar');
  const physical=inputs.shape;
  const braces=Object.keys(physical.brace_beds_mm);
  const fan=braces.filter(k=>k.startsWith('brace_fan_')).length;
  const rear=braces.filter(k=>k.startsWith('brace_back_')).length;
  const contact=$derived(view==='braces'?'golpe':view==='back'?'percussive':'tambora');

  onMount(()=>{
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    const preference=()=>{
      reduced=motion.matches;
      if(reduced)moving=false;
    };
    preference();
    motion.addEventListener('change',preference);
    supported=hasWebGL2();
    loaded=true;
    return ()=>motion.removeEventListener('change',preference);
  });
  $effect(()=>{
    if(!showStage||module)return;
    const request=import('../stage/TwinStage.svelte');
    request.catch(()=>error=true);
    module=request;
  });

  $effect(()=>{
    // Body shortcuts and the inspection controls share one camera.
    moving=false;
    tilt=view==='braces'||view==='back'?14:29;
  });
</script>

<section class="instrument" aria-label="Guitar construction and sound">
  <div class="bar">
    <div class="switch" role="group" aria-label="Inspect the instrument">
      {#each views as [key,text] (key)}
        <button type="button" aria-pressed={view===key} onclick={()=>view=key}>{text}</button>
      {/each}
    </div>
    {#if view==='modes'}
      <div class="settings">
        <select aria-label="Vibration mode" bind:value={choice}>
          {#each modes as mode,i (i)}
            <option value={i}>{names[i]} · {mode.hz.toFixed(1)} Hz</option>
          {/each}
        </select>
        {#if !reduced}
          <button type="button" aria-pressed={moving} onclick={()=>moving=!moving}>{moving?'Pause motion':'Show motion'}</button>
        {/if}
      </div>
    {:else if showStage}
      <label class="angle">Tilt <input type="range" min="2" max={inside?42:72} step="1" bind:value={tilt} aria-valuetext={tilt+' degrees'}/><b>{tilt}°</b></label>
    {/if}
  </div>
  <div class="surface" class:inside class:fields={view==='modes'}>
    {#if showStage && module}
      <div hidden={view==='modes'} class="rig">
        {#await module}
          <GuitarPlan view={frame}/>
        {:then { default: TwinStage }}
          {#key sheet}
            <TwinStage twinUrl={CLASSICAL_GUITAR_TWIN_URL}
              provenanceUrl={loader?'#pack-sources':CLASSICAL_GUITAR_PROVENANCE_URL}
              {loader} {events} view={frame} {tilt} currentTime={at} playing={running} {speed}
              shown={view!=='modes'} onfail={()=>error=true}/>
          {/key}
        {:catch}
          <GuitarPlan view={frame}/>
        {/await}
      </div>
    {:else if view!=='modes'}
      <GuitarPlan view={frame}/>
    {/if}
    {#if view==='modes'}
      <PlateMap mode={modes[choice]} rocking={choice===2} {moving} />
    {/if}
  </div>
  <div class="info">
    <div class="description">
      {#if view==='modes'}
        <p><strong>{names[choice]} · {modes[choice].hz.toFixed(1)} Hz</strong> · Predicted movement, enlarged{moving?' at half a cycle per second':''}.</p>
        <p class="key"><i class="out"></i>Toward the strings <i class="in"></i>Away from them · at the starting phase</p>
      {:else}
        <p><strong>{sheetName}</strong>
          {#if view==='braces'} · {fan} fan braces, two crossbars and two closing bars. The back and its bars are hidden.
          {:else if view==='back'} · {rear} transverse braces. The soundboard and neck are hidden.
          {:else} · {physical.tail_mm+physical.bridge_x_mm-inputs.neck.joint_mm} mm body · {physical.depth_mm} mm deep · <span class="unit">{(physical.cavity_mm3/1e6).toFixed(2)} L</span>
          {/if}
        </p>
        {#if changed}<p>The drawing shows the original build. The sound and modes use your setup.</p>
        {:else if error}<p>3D is unavailable. The plan uses the same model.</p>
        {:else}<p>Tap the soundboard, bridge or back to hear its response.</p>{/if}
      {/if}
    </div>
    <div class="taps" role="group" aria-label="Hear the body">
      {#each taps as [kind,label] (kind)}
        <button type="button" onclick={()=>{heard=kind;ontap(kind);}} class:related={contact===kind && view!=='modes'}>{label}</button>
      {/each}
    </div>
  </div>
  <GuitarMeasurements {view} {instrument} {heard} {waveWorker} frequencies={modes.map(mode=>mode.hz)} volume={physics.volume*1000}/>
</section>

<style>
  .instrument { display:grid; gap:.75rem; grid-template-columns:minmax(0,1fr); }
  .bar,.info,.switch,.settings,.angle,.taps { display:flex; align-items:center; gap:.5rem; min-width:0; }
  .bar,.info { justify-content:space-between; flex-wrap:wrap; gap:.625rem 1rem; }
  button,select { border:var(--line); background:var(--glass); color:var(--color-text-primary); cursor:pointer;
    font:600 .8125rem var(--font-sans); border-radius:8px; padding:0 .85rem; min-height:44px; touch-action:manipulation; }
  select {min-width:0; background:var(--color-nuit-surface); padding-right:.375rem;}
  .switch {gap:0;}
  .switch button{color:var(--soft);background:transparent; border-color:transparent;}
  .switch button[aria-pressed="true"]{color:var(--lit);background:var(--glass);}
  :is(button,select):hover {background-color:#ffffff12; border-color:#ffffff36;}
  button:active { background:#ffffff21; }
  :is(button,input,select):focus-visible { outline:2px solid var(--lit);outline-offset:2px;}
  .angle {color:var(--soft); font-size:.8125rem;}
  .angle b {min-width:3ch;font-weight:500;color:var(--color-text-primary);text-align:right;}
  .angle input {appearance:none;width:9rem;margin:0 .375rem;height:44px;cursor:pointer;background:transparent;}
  .angle input::-webkit-slider-runnable-track {height:5px;background:var(--soft);border-radius:4px;}
  .angle input::-webkit-slider-thumb {appearance:none;width:17px;height:17px;border-radius:50%;background:var(--lit);margin-top:-6px;}
  .angle input::-moz-range-track {height:5px;background:var(--soft);border-radius:4px;}
  .angle input::-moz-range-thumb {width:17px;height:17px;border-radius:50%;border:0;background:var(--lit);}
  .surface { min-width:0; width:100%; height:clamp(245px,36vw,435px); background:var(--color-nuit-base);
    border:var(--line);border-radius:12px; overflow:hidden; position:relative; }
  .rig { position:absolute; inset:0; }
  .rig[hidden]{display:none;}
  .description{flex:1 1 24rem;}
  .description p {margin:0; font-size:.8125rem; color:var(--soft);}
  .unit {white-space:nowrap;}
  .description strong{color:var(--color-text-primary);font-size:.875rem;}
  .description p + p {margin-top:.25rem;}
  .key i{display:inline-block;width:.7rem;height:.7rem;margin:0 .375rem 0 0;background:var(--lit);border-radius:50%;}
  .key .in{border-radius:2px;background:var(--color-neon-violet-text,#a78bfa);margin-left:.75rem;}
  .taps {flex-wrap:wrap;}
  .related {border-color:#ffffff40;}
  @media(max-width:740px) {
    .bar {gap:.25rem;}
    .switch,.angle,.settings,.taps{width:100%;}
    .switch button,.taps button,.angle input,.settings select{flex:1;}
    .angle input{min-width:0;}
    button,select{font-size:.8125rem; padding:0 .625rem;}
    .surface {height:clamp(155px,44vw,290px);}
    .inside {height:clamp(240px,70vw,360px);}
    .fields {height:clamp(180px,51vw,305px);}
    .description{flex-basis:100%;}
  }
  @media(max-width:400px){button,select {padding:0 .375rem;font-size:.75rem;} .settings button{flex-shrink:0}}
</style>
