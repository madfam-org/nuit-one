<script lang="ts">

  import {gain,limit,type Take} from '$lib/synesthesia/capture.js';
import type {Catalogue,Instrument,Player,Program} from '$lib/synesthesia/contract.js';
  import {hasCleanPath,hasContact,hasLowReeds,shareResponse,usesAir} from '$lib/synesthesia/gesture.js';
  import {formatTime} from '$lib/synesthesia/inspection.js';
  import {playableName,pretty} from '$lib/synesthesia/keys.js';
  import {sourceLink} from '$lib/synesthesia/load.js';
  import Icon from './Icon.svelte';
  import Print from './Print.svelte';

  let {sample,api,item,data,frame,lang,available,program}:{
    sample:Take;api:Player;item:Instrument;data:Catalogue;frame:number;lang:'en'|'es';available:boolean;program:Program
  }=$props();
  const es=$derived(lang==='es');
  let open=$state(false);
  let count=$state(8);
  const v=$derived(sample.voice);
  const origin=$derived(v.net.origin);
  const air=$derived(Math.round((v.c.airRise??0)*1000));
  const drive=$derived.by(()=>{
    const query=new URLSearchParams({port:String(sample.port)});
    if(air)query.set('air',String(air));
    shareResponse(query,v);
    return query.toString();
  });
  const lab=$derived('https://vibes-lab.madfam.io/?'+drive+'#'+item.slug);
  const studio=$derived('https://app.yantra4d.com/projects?instrument='+item.slug+'&'+drive);
  function endpoint(to:number){
    const params=new URLSearchParams(drive);
    params.set('port',String(to));
    params.delete('to');
    params.delete('sweep');
    return 'https://app.yantra4d.com/projects?instrument=theremin&'+params;
  }
  const t=$derived(frame/v.c.rate);
  const hand=$derived(v.c.phrase?.field?api.sweepAt(v,t):null);
  const assembly=$derived('https://github.com/madfam-org/solid-hyperobjects/tree/'+origin.commit+'/assemblies/'+item.slug);
  const relation=$derived((es?{
    direct:'del mismo tipo',components:'de sus componentes',related:'de un instrumento afín',model:'Sólo modelo'
  }:{
    direct:'of the same instrument type',components:'of individual components',related:'of a related instrument',model:'Model only'
  })[item.calibration]);
  const table=$derived.by(()=>{
    if(!open)return [];
    const f=sample.at(t);
    const g=gain(sample,frame);
    return v.waves.map((w,j)=>{
      const phase=api.phase(w,t,v.c)*180/Math.PI;
      return {index:j,level:Math.abs(f.levels[j])*g,source:w.role,hz:api.frequency(w,t,v.c),
        phase:t<w.delay?'—':(((phase%360)+360)%360).toFixed(1)+'°',colour:f.colours[j].hue};
    }).sort((a,b)=>b.level-a.level||a.index-b.index).slice(0,count);
  });
  function save(){
    const n=limit(sample)+1;
    const audio=api.wav([sample.channels[0].subarray(0,n),sample.channels[1].subarray(0,n)],v.c.rate);
    const url=URL.createObjectURL(new Blob([audio],{type:'audio/wav'}));
    const a=document.createElement('a');
    a.href=url;a.download='nuit-'+item.slug+'-'+sample.port+'-'+sample.id+'.wav';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
</script>

<details bind:open>
  <summary>
    <Icon name="details" size={17}/>
    {es?'Mediciones y fuentes':'Measurements & sources'}
    <Icon name="down" size={16}/>
  </summary>
  {#if open}
    <div class="inside">
      <div class="intro">
        <p>{es?'Simulación física sin medir en un ejemplar real. El movimiento muestra amplitudes relativas. La onda muestra el promedio de los dos canales antes del volumen y del limitador.':'This model has no measurements from a specific specimen. Motion uses relative amplitude. The wave averages the two digital channels before volume and limiting.'}</p>
        {#if available&&sample.filled>1}
          <button class="download" onclick={save}><Icon name="download" size={17}/>{es?'Guardar gesto':'Save gesture'} · WAV 24-bit</button>
        {/if}
      </div>
      {#if sample.gaps}
        <p role="status">{es?'El navegador no procesó a tiempo todas las muestras. Huecos en la señal':'The device missed part of this sound. Gaps in the signal'} · {formatTime(sample,sample.gaps)}</p>
      {/if}
      <dl>
        <div><dt>{es?'Muestra':'Sample'}</dt><dd>{frame} · {formatTime(sample,frame)}</dd></div>
        <div><dt>{es?'Frecuencia de muestreo':'Sample rate'}</dt><dd>{v.c.rate/1000} kHz</dd></div>
        <div><dt>{es?'Señal central':'Mid signal'}</dt><dd>{sample.mid[frame].toFixed(5)} FS</dd></div>
        {#if hand}
          <div><dt>{es?'Recorrido de la mano':'Hand sweep'}</dt><dd>{v.port.label[lang]} {es?'a':'to'} {v.net.ports[hand.to].label[lang]} · {hand.ms} ms</dd></div>
          <div><dt>{es?'Distancia a la antena':'Antenna gap'}</dt><dd>{hand.distanceMm.toFixed(3)} mm</dd></div>
          <div><dt>{es?'Frecuencia actual':'Current frequency'}</dt><dd>{hand.hz.toFixed(3)} Hz</dd></div>
          <div><dt>{es?'Periodo actual':'Current period'}</dt><dd>{(1000/hand.hz).toFixed(4)} ms</dd></div>
          <div><dt>{es?'Trayecto':'Distance covered'}</dt><dd>{(100*hand.progress).toFixed(2)}%</dd></div>
        {:else}
          <div><dt>{es?'Periodo nominal':'Nominal period'}</dt><dd>{(1000/v.f0).toFixed(4)} ms</dd></div>
        {/if}
        <div><dt>{es?'Parciales activos en el modelo':'Model partials in use'}</dt><dd>{v.waves.length} / {v.available}</dd></div>
        <div><dt>{es?'Fuerza':'Effort'}</dt><dd>{Math.round(v.c.velocity*100)}%</dd></div>
        {#if hasContact(v.net,v.index)}
          <div><dt>{es?'Contacto principal':'Primary contact'}</dt><dd>{Number((v.contact*100).toFixed(2))}%</dd></div>
        {/if}
        {#if v.crossings?.length}
          <div><dt>{es?'Pulsación del orden':'Course stroke'}</dt>
            <dd>{v.c.stroke==='reverse'?(es?'Última a primera':'Last to first'):(es?'Primera a última':'First to last')} · 1 m/s</dd></div>
          <div><dt>{es?'Contacto por cuerda':'String arrivals'}</dt>
            <dd>{v.crossings.map(hit=>hit.seconds===0?'0':(hit.seconds*1000).toFixed(3)).join(' · ')} ms</dd></div>
        {/if}
        {#if v.c.tune}
          <div><dt>{es?'Afinación':'Tuning'}</dt><dd>{Number(v.c.tune.toFixed(6))} ¢</dd></div>
        {/if}
        {#if origin.slug==='synthesizer'}
          {@const pulse=Math.round((v.c.oscillatorMix??.5)*100)}
          <div><dt>{es?'Mezcla de osciladores':'Oscillator mix'}</dt>
            <dd>{100-pulse}% {es?'sierra':'saw'} · {pulse}% {es?'pulso':'pulse'}</dd></div>
        {/if}
        {#if hasLowReeds(v.net)}
          <div><dt>{es?'Registro de lengüetas':'Reed register'}</dt><dd>{v.c.register===false
            ? (es?'Solo principal':'Main only') : (es?'Principal y grave':'Main and low')}</dd></div>
          <div><dt>{es?'Frecuencias nominales':'Nominal reed frequencies'}</dt>
            <dd>{v.ids.map(id=>v.net.systems[id]!.hz.toFixed(2)+' Hz').join(' · ')}</dd></div>
        {/if}
        {#if hasCleanPath(v.net)}
          <div><dt>{es?'Señal':'Signal path'}</dt><dd>{v.c.technique==='clean'
            ? (v.fitApplied??!!v.fit) ? (es?'Amplificador limpio':'Clean amp')
              : (es?'Modelo sin ajuste. Sube la calibración para activar el amplificador limpio.':'Unfitted model. Raise calibration to activate the clean amp.')
            : (es?'Pastilla directa':'Direct pickup')}</dd></div>
        {/if}
        {#if usesAir(v.net)}
          <div><dt>{es?'Entrada de aire':'Air rise'}</dt><dd>{air} ms</dd></div>
        {/if}
        <div><dt>{es?'Semilla':'Seed'}</dt><dd>{v.c.seed}</dd></div>
        <div><dt>{es?'Gesto':'Gesture'}</dt><dd>{playableName(v.port,lang)}</dd></div>
        <div><dt>{es?'Puerto del grafo':'Graph port'}</dt><dd>{sample.port}</dd></div>
      </dl>
      {#if sample.settings&&available&&sample.filled>1}
        {#key sample.id}<Print {sample} {program} {lang}/>{/key}
      {/if}
      <div class="section">
        <h3>{es?'Parciales por amplitud':'Partials by amplitude'}</h3>
        <select aria-label={es?'Filas':'Rows'} bind:value={count}>
          <option value={8}>8</option><option value={24}>24</option>
          <option value={2048}>{es?'Todos':'All'}</option>
        </select>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr><th>{es?'Origen':'Source'}</th><th>Hz</th><th>{es?'Fase':'Phase'}</th><th>{es?'Amplitud':'Amplitude'}</th><th>{es?'Matiz':'Hue'}</th></tr>
          </thead>
          <tbody>
            {#each table as w}
              <tr><td>{pretty(w.source)}</td><td>{w.hz.toFixed(2)}</td><td>{w.phase}</td>
                <td>{w.level.toFixed(5)}</td><td><i style:background={`hsl(${w.colour} 90% 69%)`}></i>{Math.round(w.colour)%360}°</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p>{es?'La frecuencia y la fase siguen la modulación. El matiz sigue el tono nominal de cada parcial y se repite cada octava.':'Frequency and phase follow modulation. Hue follows each partial’s nominal pitch and repeats every octave.'}</p>
      <h3>{es?'Fuentes y calibración':'Sources & calibration'}</h3>
      {#if item.calibration==='model'}
        <p>{es?'Sin calibración con grabaciones.':'No recording calibration.'}</p>
      {:else}
        <p>{es?'El modelo usa referencias CC0':'Model fitted to CC0 references'} {relation} ({item.observations}). {es?'Calibración solicitada':'Requested calibration'} {Math.round(v.c.calibration*100)}%.
          {#if !(v.fitApplied??!!v.fit)}{es?'Este gesto usa el modelo sin ajuste.':'No recording fit was applied to this gesture.'}{/if}
        </p>
        {#if v.balanced}
          <p>{es?'El ajuste de esta técnica modifica el timbre y el decaimiento sin cambiar las frecuencias de resonancia.':'This technique adjusts tone and decay while keeping the model’s resonant frequencies.'}</p>
        {/if}
      {/if}
      <div class="links">
        <a href={sourceLink(data,v.net)} target="_blank" rel="noreferrer">{es?'Grafo y créditos':'Graph & credits'} · MIT <Icon name="linked" size={14}/></a>
        <a href={studio} target="_blank" rel="noreferrer">{es?'Ver piezas en Yantra4D':'Inspect parts in Yantra4D'} <Icon name="linked" size={14}/></a>
        {#if hand}
          <a href={endpoint(hand.to)} target="_blank" rel="noreferrer">{es?'Posición final en Yantra4D':'End position in Yantra4D'} <Icon name="linked" size={14}/></a>
        {/if}
        <a href={assembly} target="_blank" rel="noreferrer">{es?'Geometría':'Geometry'} · {origin.licences.join(', ')} <Icon name="linked" size={14}/></a>
        <a href={lab} target="_blank" rel="noreferrer">Vibes Lab <Icon name="linked" size={14}/></a>
      </div>
    </div>
  {/if}
</details>

<style>
  details{margin-top:1rem;border-top:1px solid var(--line);color:var(--color-text-secondary);font-size:.875rem;}
  summary,button,.section,.intro,.links,a{display:flex;gap:.5rem;align-items:center;}
  summary{list-style:none;cursor:pointer;min-height:54px;font-weight:520;}
  summary::-webkit-details-marker{display:none}
  summary:hover,details[open] summary,h3{color:var(--color-text-primary);}
  summary :global(svg:last-child){margin-left:auto;}
  details[open] summary :global(svg:last-child){transform:rotate(180deg)}
  .inside{display:grid;grid-template-columns:minmax(0,1fr);gap:1rem;}
  .intro,.section{flex-wrap:wrap;justify-content:space-between;gap:1rem;}
  p{max-width:76ch;line-height:1.6;margin:0;}
  .intro p{flex:1 1 48ch;}
  button,select{min-height:44px;min-width:44px;cursor:pointer;border:1px solid #ffffff35;padding:0 .65rem;color:var(--color-text-primary);border-radius:8px;background:var(--color-nuit-surface);}
  dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13.2rem),1fr));gap:1rem;margin:0;}
  dd{font:.84rem/1.4 var(--font-mono);color:var(--color-text-primary);margin:.23rem 0 0;overflow-wrap:anywhere;}
  h3{margin:0;font-size:1rem;font-weight:590;}
  .scroll{overflow:auto;max-height:20rem;}
  table{width:100%;font:.82rem/1.35 var(--font-mono);font-variant-numeric:tabular-nums;color:var(--color-text-primary);border-collapse:collapse;}
  th,td{white-space:nowrap;text-align:right;padding:.52rem .63rem;border-bottom:1px solid var(--line);}
  th{position:sticky;top:0;z-index:1;color:var(--color-text-secondary);background:var(--color-nuit-surface);font:500 .82rem var(--font-sans);}
  th:first-child,td:first-child{text-align:left;font-family:var(--font-sans);}
  i{width:.62rem;height:.62rem;border-radius:50%;display:inline-block;margin-right:.5rem;}
  .links{flex-wrap:wrap;gap:.4rem 1.75rem;}
  a{color:var(--accent);min-height:44px;}
  a:hover{text-decoration:underline;text-underline-offset:3px;}
</style>
