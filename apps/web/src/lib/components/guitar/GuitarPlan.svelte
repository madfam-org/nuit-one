<script lang="ts">
  import type { StageView } from '@nuit-one/stage/three';
  import { inputs } from '../../guitar/acoustics/instrument.js';
  import maps from '../../guitar/acoustics/shapes.json';

  const {view}: {view:StageView}=$props();
  const paths=maps.paths;
  const members=Object.entries(paths);
  const complete=$derived(view==='guitar');
  const rear=$derived(view==='back');
  const [x0,y0,x1,y1]=maps.bounds;
  const windowBox=$derived(complete?
    [inputs.neck.tip_mm-20, y0-12,x1-inputs.neck.tip_mm+40,y1-y0+24]:
    [x0-14,y0-14,x1-x0+28,y1-y0+28]);
</script>

<svg role="img" aria-label={complete?'Plan of the complete classical guitar':rear?'Three transverse bars inside the back':'Underside of the soundboard with seven fan braces and four cross and closing bars'} viewBox={windowBox.join(' ')} fill-rule="evenodd">
  <g transform={view==='braces'?undefined:'scale(1,-1)'}>
    <path d={rear?paths.back:paths.soundboard} fill={rear?'#793f27':'#d59b58'} stroke="#fad39d" stroke-width="1.5"/>
    {#if complete}
      <path d={paths.neck} fill="#814e31" stroke="#b78966" />
      <path d={paths.fingerboard} fill="#412719" />
      <path d={paths.rosette} fill="#693b28" stroke="#4a271d" />
      <path d={paths.bridge} fill="#452b21"/>
      <path d={paths.saddle} fill="#fff4d5"/>
      <path d={paths.nut} fill="#efe5cd"/>
      {#each members as [name,d] (name)}
        {#if name.startsWith('tuner_') || name.startsWith('fret_')}
          <path {d} fill="#d2cbbd" />
        {/if}
      {/each}
      {#each members as [name,d] (name)}
        {#if name.startsWith('string_')}
          <path {d} fill="#faf2de" stroke="#fff5df" stroke-width=".24" />
        {/if}
      {/each}
    {:else}
      <path d={paths.rim} fill="#63331d" stroke="#4b281e"/>
      {#each members as [name,d] (name)}
        {#if name.startsWith('brace_') && name.startsWith('brace_back_')===rear}
          <path {d} fill="#ffdb9e" stroke="#885a32" stroke-width=".95"/>
        {/if}
      {/each}
    {/if}
  </g>
</svg>

<style>
  svg { display:block; width:100%; height:100%; }
</style>
