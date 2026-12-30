<script lang="ts">
  import type {Network} from '$lib/synesthesia/contract.js';
  import {defaults,effortLevels,type Gesture,hasCleanPath,hasLowReeds,usesAir} from '$lib/synesthesia/gesture.js';

  let {net,lang,g=$bindable(),volume,setVolume}: {net:Network;lang:'en'|'es';g:Gesture;volume:number;setVolume:(v:number)=>void}=$props();
  const es=$derived(lang==='es');
  const wires=$derived(net.systems.some(s=>s.motion?.kind==='wire'));
  const hitting=$derived(net.systems.some(s=>['beam','kettle','open-film','metal-shell','loaded-skin','coupled-heads'].includes(s.law)));
  const name=$derived(net.origin.slug);
  const sweeping=$derived(name==='theremin'&&g.target!==null);
  const electric=$derived(hasCleanPath(net));
  const levels=$derived(effortLevels(net));
  const parts=$derived(new Set(net.systems.map(s=>s.colour)));
  const percent=(v:number)=>Math.round(v*100)+'%';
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
    <label>{es?'Fuerza':'Effort'} <span class="value" aria-hidden="true">{percent(g.effort)}</span><input type="range" min={levels.length||name==='synthesizer'||name==='theremin'||hasLowReeds(net) ? 0.01 : 0.06} max="1" step=".01" bind:value={g.effort} aria-valuetext={percent(g.effort)}/></label>
    {#if usesAir(net)}
      <label>{es?'Entrada de aire':'Air rise'} <span class="value" aria-hidden="true">{g.airRiseMs} ms</span>
        <input type="range" min="0" max="2000" step="10" bind:value={g.airRiseMs}
          aria-valuetext={g.airRiseMs ? g.airRiseMs+(es?' milisegundos':' milliseconds') : (es?'Inmediata':'Immediate')}/>
      </label>
    {/if}
    <label>{es?'Afinación':'Tuning'} <span class="value" aria-hidden="true">A4 · {Number(g.reference.toFixed(3))} Hz</span>
      <input type="range" min={name==='theremin'?220:415} max={name==='theremin'?880:466} step={name==='theremin'?'any':1} bind:value={g.reference}/></label>
    {#if wires||hitting}
      <label>{es?'Contacto':'Contact'} <span class="value" aria-hidden="true">{g.contact===null?(es?'Natural':'Default'):percent(g.contact)}</span>
        <input type="range" min=".02" max=".98" step=".01" value={g.contact??net.actuator.contact} oninput={e=>g.contact=e.currentTarget.valueAsNumber}/>
      </label>
    {/if}
    {#if net.family!=='electronic'}
      <label>{es?'Dureza':'Hardness'} <span class="value" aria-hidden="true">{percent(g.hardness)}</span><input type="range" min="0" max="1" step=".01" bind:value={g.hardness}/></label>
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
        {#if net.actuator.sustain}
          <option value="short">{es?'Corta':'Short'}</option>
        {:else}
          <option value="mute">{es?'Apagada':'Muted'}</option>
        {/if}
      </select>
    </label>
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
  .levels button{color:inherit;background:var(--color-nuit-surface);min-height:44px;min-width:50px;font:inherit;font-variant-numeric:tabular-nums;border-radius:8px;border:1px solid #ffffff45;cursor:pointer}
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
