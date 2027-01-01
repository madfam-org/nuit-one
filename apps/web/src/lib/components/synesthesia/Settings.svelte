<script lang="ts">
  import {untrack} from 'svelte';
  import type {Network,Player} from '$lib/synesthesia/contract.js';
  import {allowsTechnique,defaults,effortLevels,fixedContact,type Gesture,hasCourses,hasCleanPath,hasContact,hasLowReeds,naturalContact,usesAir} from '$lib/synesthesia/gesture.js';

  let {net,api,port,lang,g=$bindable(),volume,setVolume}: {net:Network;api:Player;port:number;lang:'en'|'es';g:Gesture;volume:number;setVolume:(v:number)=>void}=$props();
  const es=$derived(lang==='es');
  const wires=$derived(net.systems.some(s=>s.motion?.kind==='wire'));
  const name=$derived(net.origin.slug);
  const sweeping=$derived(name==='theremin'&&g.target!==null);
  const electric=$derived(hasCleanPath(net));
  const levels=$derived(effortLevels(net));
  const parts=$derived(new Set(net.systems.map(s=>s.colour)));
  const percent=(v:number)=>Math.round(v*100)+'%';
  const fixed=$derived(fixedContact(g.technique));
  const point=$derived(fixed??g.contact);
  const natural=$derived(naturalContact(net,port));
  const hardness=$derived(g.hardness??(g.technique==='nail'?.89:net.actuator.hardness));
  const key=$derived(net.ports[port]);
  const applied=$derived(hasContact(net,port)?api.contactPoint(net,net.systems[key.sources[0]],key,{
    contact:g.contact,technique:g.technique,hardness,velocity:g.effort
  }):null);
  const limit=$derived(applied!==null&&Math.abs(applied-(point??natural))>.00005
    ? (es?'La empuñadura limita el golpe al ':'Grip limits the strike to ')+Number((applied*100).toFixed(2))+'%.' : '');
  // Incoming links may retune by an octave. Keep the narrower range
  // for fine adjustments when the reference is near concert pitch.
  const wide=untrack(()=>name==='theremin'||g.reference<415||g.reference>466);
  const mix=$derived(g.oscillatorMix??.5);
  const pulse=$derived(percent(mix)+(es?' pulso':' pulse'));
</script>
<div class="settings">
  <div class="tip"><span>{es?'Los ajustes se aplican al siguiente gesto.':'Changes apply to the next gesture.'}</span>
    <button onclick={()=>g=defaults(net)}>{es?'Restablecer':'Reset'}</button>
  </div>
  <div class="sliders">
    <label class="gain">{es?'Volumen':'Volume'} <span class="value" aria-hidden="true">{percent(volume)}</span>
      <input type="range" min="0" max="1" step=".01" value={volume} oninput={e=>setVolume(e.currentTarget.valueAsNumber)}/></label>
    <label>{es?'Fuerza':'Effort'} <span class="value" aria-hidden="true">{percent(g.effort)}</span><input type="range" min=".01" max="1" step=".01" bind:value={g.effort} aria-valuetext={percent(g.effort)}/></label>
    {#if usesAir(net)}
      <label>{es?'Entrada de aire':'Air rise'} <span class="value" aria-hidden="true">{g.airRiseMs} ms</span>
        <input type="range" min="0" max="2000" step="10" bind:value={g.airRiseMs}
          aria-valuetext={g.airRiseMs ? g.airRiseMs+(es?' milisegundos':' milliseconds') : (es?'Inmediata':'Immediate')}/>
      </label>
    {/if}
    <label>{es?'Afinación':'Tuning'} <span class="value" aria-hidden="true">A4 · {Number(g.reference.toFixed(3))} Hz</span>
      <input type="range" min={wide?220:415} max={wide?880:466} step={wide||!Number.isInteger(g.reference)?'any':1} value={g.reference}
        aria-valuetext={'A4 · '+Number(g.reference.toFixed(3))+' Hz'} oninput={e=>g.reference=e.currentTarget.valueAsNumber}/></label>
    {#if hasContact(net,port)}
      <label>{es?'Contacto':'Contact'} <span class="value" aria-hidden="true">{point===null?(es?'Natural':'Default'):percent(point)}</span>
        <input type="range" min=".02" max=".98" step=".01" value={point??natural} disabled={fixed!==null}
          aria-describedby={limit?'contact-limit':undefined}
          aria-valuetext={point===null?(es?'Natural, ':'Default, ')+percent(natural):percent(point)} oninput={e=>g.contact=e.currentTarget.valueAsNumber}/>
        {#if limit}<small id="contact-limit">{limit}</small>{/if}
      </label>
    {/if}
    {#if net.family!=='electronic'}
      <label>{es?'Dureza':'Hardness'} <span class="value" aria-hidden="true">{percent(hardness)}</span><input type="range" min="0" max="1" step=".01" value={hardness} oninput={e=>g.hardness=e.currentTarget.valueAsNumber}/></label>
    {/if}
    {#if wires&&net.family!=='electric'}
      <label>{es?'Resonancia simpática':'Sympathetic resonance'} <span class="value" aria-hidden="true">{percent(g.sympathy)}</span>
        <input type="range" min="0" max="1" step=".01" bind:value={g.sympathy}/></label>
    {/if}
    {#if net.family==='electric'}
      <label>{es?'Pastilla':'Pickup blend'} <span class="value" aria-hidden="true">{percent(g.pickup)}</span><input type="range" min="0" max="1" step=".01" bind:value={g.pickup}/></label>
    {/if}
    {#if !sweeping&&(net.actuator.sustain||name==='tabla')}
      <label>{es?'Expresión':'Expression'} <span class="value" aria-hidden="true">{percent(g.expression)}</span>
        <input type="range" min="0" max="1" step=".01" bind:value={g.expression}/></label>
    {/if}
    {#if net.actuator.sustain&&!sweeping}
      <label>Vibrato <span class="value" aria-hidden="true">{g.vibrato===null?(es?'Natural':'Default'):g.vibrato+' ¢'}</span>
        <input type="range" min="0" max="70" step="1" value={g.vibrato??0} oninput={e=>g.vibrato=e.currentTarget.valueAsNumber}/></label>
    {:else if !net.actuator.sustain}
      <label>{es?'Amortiguación':'Damping'} <span class="value" aria-hidden="true">{percent(g.damping)}</span>
        <input type="range" min="0" max="1" step=".01" bind:value={g.damping}/></label>
    {/if}
    {#if net.properties.rotor_hz}
      <label>Rotor <span class="value" aria-hidden="true">{g.rotor.toFixed(1)} Hz</span>
        <input type="range" min="0" max="12" step=".1" bind:value={g.rotor}/></label>
    {/if}
    {#if name==='synthesizer'}
      <label>{es?'Mezcla de osciladores':'Oscillator mix'} <span class="value" aria-hidden="true">{pulse}</span>
        <input type="range" min="0" max="1" step=".01" value={mix}
          aria-valuetext={pulse+', '+percent(1-mix)+(es?' diente de sierra':' saw')}
          oninput={e=>g.oscillatorMix=e.currentTarget.valueAsNumber}/></label>
    {/if}
    <label>{es?'Brillo':'Brightness'} <span class="value" aria-hidden="true">{Math.round(g.brightness*100)}</span>
      <input type="range" min="-1" max="1" step=".01" bind:value={g.brightness}/></label>
    <label>{es?'Textura':'Texture'} <span class="value" aria-hidden="true">{percent(g.texture)}</span>
      <input type="range" min="0" max="2" step=".01" bind:value={g.texture}/></label>
    {#if net.response.ids}
      <label>{es?'Calibración':'Calibration'} <span class="value" aria-hidden="true">{percent(g.calibration)}</span>
        <input type="range" min="0" max="1" step=".01" bind:value={g.calibration}/></label>
    {/if}

  </div>
  <div class="actions">
    <label>{electric?(es?'Pulsación y señal':'Pluck and signal'):(es?'Técnica':'Technique')}
      <select bind:value={g.technique}>
        <option value="main">{electric?(es?'Pastilla directa':'Direct pickup'):'Natural'}</option>
        {#if electric}
          <option value="clean">{es?'Amplificador limpio':'Clean amp'}</option>
        {/if}
        {#if net.family==='bowed'}<option value="pizzicato">Pizzicato</option>{/if}
        {#if wires&&net.actuator.kind==='pluck'}
          <option value="tasto">Sul tasto</option>
          <option value="nail">{es?'Con uña':'Fingernail'}</option>
        {/if}
        {#if allowsTechnique(net,'short')}
          <option value="short">{es?'Corta':'Short'}</option>
        {/if}
        {#if allowsTechnique(net,'mute')}
          <option value="mute">{net.actuator.sustain?(es?'Con sordina':'With mute'):(es?'Apagada':'Muted')}</option>
        {/if}
      </select>
    </label>
    {#if hasContact(net,port)&&point!==null}
      <div class="levels">
        <button type="button" onclick={()=>{g.contact=null;if(fixed!==null)g.technique='main'}}>
          {es?'Contacto natural':'Use natural contact'}
        </button>
      </div>
    {/if}
    {#if hasCourses(net)}
      <label>{es?'Pulsación del orden':'Course stroke'}
        <select bind:value={g.stroke}>
          <option value="together">{es?'Cuerdas a la vez':'Strings together'}</option>
          <option value="forward">{es?'Primera a última':'First to last'} · 1 m/s</option>
          <option value="reverse">{es?'Última a primera':'Last to first'} · 1 m/s</option>
        </select>
      </label>
    {/if}
    {#if name==='synthesizer'}
      <div class="levels" role="group" aria-label={es?'Mezclas de osciladores':'Oscillator presets'}>
        <span>{es?'Osciladores':'Oscillators'}</span>
        {#each [0,.5,1] as ratio,i}
          <button type="button" aria-pressed={mix===ratio} onclick={()=>g.oscillatorMix=ratio}>
            {(es?['Sierra','Ambos','Pulso']:['Saw','Both','Pulse'])[i]}
          </button>
        {/each}
      </div>
    {/if}
    {#if levels.length}
      <div class="levels" role="group" aria-label={es?'Intensidades de referencia':'Reference efforts'}>
        <span>{es?'Fuerza de referencia':'Reference effort'}</span>
        {#each levels as strength}
          <button type="button" aria-pressed={g.effort===strength} onclick={()=>g.effort=strength}
            aria-label={es?'Fuerza del '+percent(strength):percent(strength)+' effort'}>{percent(strength)}</button>
        {/each}
      </div>
    {/if}
    {#if parts.has('pull')}
      <label><input type="checkbox" bind:checked={g.pull}/>{es?'Abrir fuelle':'Pull bellows'}</label>
    {/if}
    {#if hasLowReeds(net)}
      <label><input type="checkbox" bind:checked={g.register}/>{es?'Registro bajo':'Low register'}</label>
    {/if}
    {#if parts.has('drone')}
      <label><input type="checkbox" bind:checked={g.drones}/>{es?'Bordones':'Drones'}</label>
    {/if}
  </div>
  {#if electric}
    <p class="routing">{g.calibration===0
      ? (es?'Sube la calibración para oír las dos señales.':'Raise calibration to hear the signal paths.')
      : (es?'El amplificador usa una pulsación natural. Las demás técnicas usan la pastilla directa.'
           :'Clean amp uses a natural pluck. Other techniques use the direct pickup.')}</p>
  {/if}
</div>

<style>
  .settings{font-size:.865rem;border-top:1px solid #ffffff19;padding:.9rem 0 1.15rem;}
  .tip,.actions{display:flex;align-items:center;gap:1rem;flex-wrap:wrap;}
  .tip{justify-content:space-between;gap:0;color:var(--color-text-secondary);margin-bottom:.55rem;}
  .tip button{background:none;color:var(--color-text-primary);border:0;cursor:pointer;min-height:44px;padding:0 .5rem;text-decoration:underline;text-underline-offset:4px;}
  .sliders{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:.6rem 2.1rem;}
  .sliders label{display:grid;grid-template-columns:1fr auto;align-items:center;gap:0 .4rem;}
  .value{font:500 .786rem/1.2 var(--font-mono);font-variant-numeric:tabular-nums;color:var(--color-text-secondary)}
  input{accent-color:var(--accent);cursor:pointer;margin:0;}
  input[type=range]{grid-column:1/-1;width:100%;min-width:0;height:44px;}
  input[type=checkbox]{width:19px;height:19px}
  .actions{margin-top:.7rem}
  .levels{display:flex;align-items:center;flex-wrap:wrap;gap:.45rem}
  .levels button{color:inherit;background:var(--color-nuit-surface);min-height:44px;min-width:50px;padding:.3rem .65rem;font:inherit;font-variant-numeric:tabular-nums;border-radius:8px;border:1px solid #ffffff45;cursor:pointer}
  .levels button:hover{border-color:var(--accent)}
  .levels button[aria-pressed=true]{background:var(--accent);color:var(--color-nuit-surface);border-color:var(--accent)}
  .routing{margin:.65rem 0 0;max-width:66ch;line-height:1.5;color:var(--color-text-secondary)}
  .actions label:has(select){flex-wrap:wrap;max-width:100%}
  .actions select{max-width:100%;min-width:0}
  .actions label{display:flex;gap:.6rem;align-items:center;cursor:pointer;min-height:44px;}
  select{font:inherit;background:var(--color-nuit-surface);border:1px solid #ffffff29;color:inherit;padding:0 .6rem;min-height:44px;border-radius:8px;}
  @container room (min-width:876px){.sliders label.gain{display:none;}}
  @container room (max-width:555px){
    .sliders{grid-template-columns:repeat(2,minmax(0,1fr));gap:.4rem 1rem;}
    .sliders label{display:flex;align-items:start;flex-direction:column;gap:.2rem}
  }
</style>
