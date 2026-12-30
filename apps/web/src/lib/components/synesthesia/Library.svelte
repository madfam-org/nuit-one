<script lang="ts">
  import {tick} from 'svelte';
  import type {Catalogue, Instrument} from '$lib/synesthesia/contract.js';
  import {familyName} from '$lib/synesthesia/keys.js';
  import Icon from './Icon.svelte';

  let {catalogue,lang,selected,choose}:{
    catalogue:Catalogue;lang:'en'|'es';selected:Instrument;choose:(row:Instrument)=>void
  }=$props();
  const es=$derived(lang==='es');
  let panel:HTMLDialogElement;
  let field:HTMLInputElement;
  let query=$state('');
  let family=$state('');
  const families=$derived([...new Set(catalogue.instruments.map(r=>r.family))].sort());
  const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const results=$derived(catalogue.instruments.filter(r=>(!family||r.family===family)&&
    fold([r.slug,r.name.en,r.name.es,r.action,r.family,familyName(r.family,'es'),familyName(r.family,'en')].join(' ')).includes(fold(query.trim()))));
  export async function open(){
    query='';family='';
    await tick();panel.showModal();field.focus();
  }
  function pick(row:Instrument){panel.close();if(row.slug!==selected.slug)choose(row);}
</script>

<dialog bind:this={panel} aria-labelledby="collection-title">
  <header>
    <h2 id="collection-title">{es?'Elige un instrumento':'Choose an instrument'}</h2>
    <button aria-label={es?'Cerrar':'Close'} onclick={()=>panel.close()}><Icon name="close"/></button>
  </header>
  <div class="filters">
    <label><Icon name="search" size={17}/>
      <input type="search" bind:this={field} bind:value={query}
        onkeydown={e=>{if(e.key==='Enter'&&!e.isComposing&&results[0]){e.preventDefault();e.stopPropagation();pick(results[0]);}}}
        aria-label={es?'Buscar instrumentos':'Search instruments'}
        placeholder={es?'Nombre o familia':'Name or family'}/>
    </label>
    <select aria-label={es?'Familia':'Family'} bind:value={family}>
      <option value="">{es?'Todas las familias':'All families'}</option>
      {#each families as name}<option value={name}>{familyName(name,lang)}</option>{/each}
    </select>
  </div>
  <p aria-live="polite">{results.length} {es?'de':'of'} {catalogue.instruments.length}</p>
  <div class="rows">
    {#each results as row (row.slug)}
      <button onclick={()=>pick(row)} aria-current={row.slug===selected.slug?'true':undefined}>
        <span>{row.name[lang]}<small>{row.name[es?'en':'es']}</small></span>
        <span class="count">{row.ports} {row.ports===1?(es?'gesto':'gesture'):(es?'gestos':'gestures')}</span>
        <Icon name={row.slug===selected.slug?'live':'right'}/>
      </button>
    {:else}
      <p>{es?'Prueba otro nombre o familia.':'Try another name or family.'}</p>
      <button onclick={()=>{family='';query='';field.focus();}}>{es?'Mostrar todos':'Show all instruments'}</button>
    {/each}
  </div>
</dialog>

<style>
  dialog{position:fixed;inset:0;margin:auto;padding:1.3rem;border:1px solid #ffffff26;color:var(--color-text-primary);background:var(--color-nuit-surface);border-radius:12px;width:min(32rem,94vw);max-height:82dvh;box-shadow:0 8px 32px rgba(0,0,0,.4)}
  dialog[open]{display:flex;flex-direction:column;gap:.7rem}
  dialog::backdrop{background:rgba(0,0,0,.72)}
  header,.filters,button,label{display:flex;align-items:center;justify-content:space-between;gap:.6rem}
  h2{font-size:1.25rem;font-weight:650;margin:0}
  button{cursor:pointer;padding:.6rem;text-align:left;font-weight:550;border-radius:6px;color:inherit;background:transparent;font-size:1rem;min-height:44px;min-width:44px}
  button:hover{background:#ffffff0b}
  label,select{border:1px solid #ffffff28;border-radius:8px;background:var(--color-nuit-base);font-size:.9rem;height:46px;padding:0 .7rem}
  label{color:var(--color-text-secondary);flex:1;min-width:0}
  label:focus-within{outline:2px solid var(--color-neon-cyan)}
  select{max-width:45%}
  input{min-width:0;width:100%;height:44px;color:white;background:transparent;outline:none;border:0;}
  label:focus-within input:focus-visible{outline:none}
  input::placeholder{color:var(--color-text-secondary)}
  p,small,.count{font-size:.8125rem;color:var(--color-text-secondary);font-weight:400;margin:0}
  .count{margin-left:auto;white-space:nowrap}
  small{display:block}
  .rows {overflow:auto;min-height:0;scrollbar-color:#545462 transparent;padding:4px;overscroll-behavior:contain}
  .rows button{width:100%;min-height:56px}
  .rows button span:first-child{min-width:0;overflow-wrap:anywhere;text-align:left}
  .rows button[aria-current]{background:color-mix(in srgb,var(--color-nuit-surface),var(--color-neon-cyan) 15%);color:var(--color-neon-cyan)}
  .rows button[aria-current] :is(small,.count){color:var(--color-text-primary)}
  @media(max-width:510px){
    dialog{padding:.85rem}
    header h2{font-size:1.125rem}
    .filters{display:grid;grid-template-columns:minmax(0,1fr);gap:.55rem;flex:none}
    label,select{width:100%;max-width:none;font-size:1rem}
  }
</style>
