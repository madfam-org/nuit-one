<script lang="ts">
  import type {Take} from '$lib/synesthesia/capture.js';
  import {limit} from '$lib/synesthesia/capture.js';
  import type {Program} from '$lib/synesthesia/contract.js';
  import {playerPath} from '$lib/synesthesia/load.js';
  import type {Print} from '$lib/synesthesia/print.worker.js';
  import PrintWorker from '$lib/synesthesia/print.worker.ts?worker&inline';
  import Icon from './Icon.svelte';

  let {sample,program,lang}:{sample:Take;program:Program;lang:'en'|'es'}=$props();
  let rate=$state(96000);
  let active=$state(false);
  let progress=$state(0);
  let failed=$state(false);
  let partials=$state(0);
  let href=$state('');
  const es=$derived(lang==='es');
  const file=$derived('nuit-'+sample.voice.net.origin.slug+'-'+sample.port+'-'+sample.id+'-'+rate+'.wav');

  $effect(()=>{
    if(!active||!sample.settings)return;
    const worker=new PrintWorker();
    const msg:Print={program,root:playerPath(),port:sample.port,settings:sample.settings,
      sourceRate:sample.voice.c.rate,frames:limit(sample)+1,released:sample.released,fall:sample.fall,seconds:sample.voice.c.seconds,rate};
    let local='';
    function fault(){active=false;failed=true}
    worker.onmessage=({data})=>{
      if(data.error)fault();
      else if(data.file){
        partials=data.partials;
        local=URL.createObjectURL(new Blob([data.file],{type:'audio/wav'}));
        href=local;worker.terminate();
      }else progress=data.progress;
    };
    worker.onerror=fault;
    worker.postMessage(msg);
    return ()=>{
      worker.terminate();
      if(local)URL.revokeObjectURL(local);
    };
  });

  function reset(){href='';active=false;progress=0;failed=false}
</script>

<div class="print">
  <p>{es?'Recalcula el gesto con hasta 2.048 parciales y la misma semilla. Conserva la duración y el apagado. La banda modelada llega hasta 21,8 kHz.':'Render again with up to 2,048 partials and the same seed, duration and release. The model covers frequencies up to 21.8 kHz.'}</p>
  <div>
    <select aria-label={es?'Frecuencia de exportación':'Render sample rate'} bind:value={rate} disabled={active}>
      {#each [48000,96000,192000] as n}<option value={n}>{n/1000} kHz</option>{/each}
    </select>
    {#if active}
      {#if href}
        <a download={file} {href}><Icon name="download" size={16}/>{es?'Guardar WAV':'Save WAV'} · {partials} {es?'parciales':'partials'}</a>
      {:else}
        <progress aria-label={es?'Procesando':'Rendering'} value={progress} max="1"></progress>
      {/if}
      <button onclick={reset}>{href?(es?'Restablecer':'Reset'):(es?'Cancelar':'Cancel')}</button>
    {:else}
      <button onclick={()=>{failed=false;active=true;}}>{es?'Renderizar a 24 bits':'Render at 24-bit'}</button>
    {/if}
  </div>
  {#if failed}<p role="alert">{es?'No se pudo procesar este gesto.':'Could not render this gesture.'}</p>{/if}
</div>
<style>
  .print{border-block:1px solid var(--line);padding:.9rem 0;display:grid;gap:.65rem;}
  p{max-width:74ch;line-height:1.6;margin:0;}
  .print>div,a{display:flex;align-items:center;flex-wrap:wrap;gap:.6rem;}
  a{color:var(--accent);min-height:44px;}
  a:hover{text-decoration:underline;}
  progress{accent-color:var(--accent);max-width:30%;}
  select,button{min-height:44px;border:1px solid #ffffff35;padding:0 .65rem;border-radius:8px;background:var(--color-nuit-surface);color:var(--color-text-primary);cursor:pointer;}
  button:hover{background:var(--color-nuit-elevated);}
</style>
