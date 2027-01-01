<script lang="ts">

  import type {Take} from '$lib/synesthesia/capture.js';
  import type {Field,Player,Trace} from '$lib/synesthesia/contract.js';
  import {appliedContact} from '$lib/synesthesia/gesture.js';
  import {colourField,motion,partials,pressure} from '$lib/synesthesia/ink.js';
  import {clamp,pretty} from '$lib/synesthesia/keys.js';
  import {surfaceName} from '$lib/synesthesia/plate.js';
  import {measure} from '$lib/synesthesia/size.js';
  import Icon from './Icon.svelte';

  let {sample,api,frame,inspect,lang,companions=[],full=false}: {
    sample:Take;api:Player;frame:number;inspect:boolean;lang:'en'|'es';
    companions?:{take:Take;time:number}[];full?:boolean
  }=$props();

  const es=$derived(lang==='es');
  const names=$derived(es?{
    wire:'Cuerda',bar:'Barra',bore:'Presión interna',reed:'Lengüeta',shell:'Metal',head:'Membrana',
    strand:'Bordón',ray:'Corte radial',cavity:'Cavidad',voltage:'Tensión'
  }:{
    wire:'String',bar:'Bar',bore:'Bore pressure',reed:'Reed',shell:'Shell',head:'Membrane',
    strand:'Strand',ray:'Radial slice',cavity:'Cavity',voltage:'Voltage'
  });
  let visual=$state<HTMLCanvasElement>();
  let material=$state<HTMLCanvasElement>();
  let sound=$state<HTMLCanvasElement>();
  let width=$state(0),height=$state(0);
  let cycles=$state(4);
  let selected=$state<number|null>(null);
  let field=$state.raw<Field|null>(null);
  let pressureData=$state.raw<Trace|null>(null);
  let last=-1;
  let large=$state<'motion'|'wave'|null>(null);
  const part=$derived(selected??(field?.board?-1:0));
  const view=$derived(field?.span[part]??field?.span[0]);
  const point=$derived(part>=0&&view?appliedContact(sample.voice,view):null);
  const pitch=$derived(api.pitchColour(field?.sweep?.hz??sample.voice.f0));
  const bands=$derived(field?partials(field,5):[]);
  const windowMs=$derived(cycles*pitch.periodMs);

  $effect(()=>{
    if(!width||!height)return;
    const t=clamp(frame,0,Math.max(0,sample.filled-1))/sample.voice.c.rate;
    const f=sample.at(t,inspect);
    if(last!==sample.id){last=sample.id;selected=sample.voice.c.contact!=null?0:null;}
    field=f;
    if(inspect){
      const partIndex=selected??(f.board?-1:0);
      if(material&&large!=='wave')motion(material,sample,f,partIndex);
      if(sound&&large!=='motion')pressureData=pressure(sound,sample,f.frame,api,cycles)??null;
    }else if(visual){large=null;colourField(visual,sample,f,api,companions);}
  });
</script>


{#snippet zoom(area:'wave'|'motion')}
  {@const isOpen=area===large}
  {@const label=isOpen?(es?'Ver las tres vistas':'Show all three views'):area==='wave'?(es?'Ampliar onda':'Enlarge wave'):(es?'Ampliar movimiento':'Enlarge motion')}
  <button class="zoom" aria-label={label} title={label} aria-pressed={isOpen} onclick={()=>large=isOpen?null:area}>
    <Icon name={isOpen?'narrow':'widen'} size={15}/>
  </button>
{/snippet}
<div class="scope" class:inspect class:full data-focus={inspect?large:null} use:measure={(w,h)=>{width=w;height=h;}}>
  {#if inspect}
    <div class="material">
      <div class="head">
        <h3>{es?'Movimiento':'Motion'}</h3>
        {#if field&&view}
          {#if field.board||field.span.length>1}
            <select aria-label={es?'Parte en movimiento':'Moving part'} value={part} onchange={e=>selected=Number(e.currentTarget.value)}>
              {#if field.board}<option value={-1}>{surfaceName(sample.voice.net.origin.slug,field.board.surface.node,lang)}</option>{/if}
              {#each field.span as span,i}
                <option value={i}>{names[span.kind]}{field.span.length>1?' · '+pretty(span.part):''}</option>
              {/each}
            </select>
          {:else}
            <span>{names[view.kind]}</span>
          {/if}
        {/if}
        {@render zoom('motion')}
      </div>
      <div class="plot"><canvas bind:this={material} aria-label={es?'Campo relativo simulado':'Simulated relative field'}></canvas></div>
      <div class="legend">
        {#if point!==null}
          <span>
            <i class="contact"></i>
            {#if view?.kind==='shell'&&view.profile}
              {es?'Perfil desplegado · contacto al':'Flattened profile · contact at'}
            {:else}
              {es?'Contacto':'Contact'}
            {/if}
            {Number((point*100).toFixed(1))}%
          </span>
        {/if}
        {#if part===-1||view?.radial}
          <span><i class="positive"></i>{es?'Hacia ti':'Towards you'}</span>
          <span><i class="negative"></i>{es?'Hacia atrás':'Away'}</span>
        {:else if view?.rotation}
          <span><i class="bend"></i>{es?'Flexión':'Bend'}</span>
          <span><i class="twist"></i>{es?'Giro':'Twist'}</span>
          <span><i class="side"></i>{es?'Lateral':'Side'}</span>
        {:else}
          <span>{es?'Escala relativa':'Relative scale'}</span>
          {#if view&&view.mm>0}<span>{view.mm.toFixed(1)} mm</span>{/if}
        {/if}
      </div>
    </div>
    <div class="sound">
      <div class="head">
        <h3>{es?'Onda de presión':'Pressure wave'}</h3>
        <select aria-label={es?'Ventana':'Wave window'} bind:value={cycles}>
          {#each [1,2,4,8,16,64] as n}
            <option value={n}>{n} {n===1?(es?'ciclo':'cycle'):(es?'ciclos':'cycles')}</option>
          {/each}
        </select>
        {@render zoom('wave')}
      </div>
      <div class="plot"><canvas bind:this={sound} aria-label={es?'Promedio de los canales izquierdo y derecho':'Left and right channels averaged'}></canvas></div>
      <div class="legend">
        <span>{es?'Señal digital':'Digital signal'} · {windowMs.toFixed(2)} ms</span>
        <span>{pressureData?.peak?(20*Math.log10(pressureData.peak)).toFixed(1)+' dBFS':'—'}</span>
      </div>
    </div>
    <div class="light">
      <div class="head">
        <h3>{es?'Color por tono':'Pitch colour'}</h3>
        <span>{es?'Parciales':'Partials'}</span>
      </div>
      <div class="swatches">
        {#each bands as band}
          {@const p=field?.colours[band.j]}
          {#if p}
            <div class="line">
              <span>{p.hz.toFixed(1)} Hz</span>
              <div class="meter"><div style:width={Math.max(1,100*Math.sqrt(band.energy/bands[0].energy))+'%'} style:background={`hsl(${p.hue} 91% 67%)`}></div></div>
              <span>{Math.round(p.hue)%360}°</span>
            </div>
          {/if}
        {:else}
          <p>{es?'Sin señal en este punto':'No signal at this position'}</p>
        {/each}
      </div>
      <div class="legend"><span>{es?'30° por semitono':'30° per semitone'}</span><span>{es?'Do':'C'} 32°</span></div>
    </div>
  {:else}
    <canvas class="performance" bind:this={visual}
      aria-label={es?'Los colores siguen la altura de los parciales':'Colours follow the pitches of the sounding partials'}></canvas>
  {/if}
</div>

<style>
  .scope{height:100%;min-width:0;position:relative;isolation:isolate}
  canvas{display:block;width:100%;height:100%;min-height:0;min-width:0;contain:size;pointer-events:none;}
  .plot{position:relative;min-width:0;min-height:0;overflow:hidden;}
  .plot canvas,.performance{position:absolute;inset:0}
  .inspect{display:grid;grid-template-columns:1.05fr 1.28fr 1fr;grid-template-rows:minmax(0,1fr);gap:0;}
  .inspect>div{display:grid;grid-template-rows:auto minmax(52px,1fr) auto;gap:10px;min-width:0;min-height:0;padding:14px 20px;}
  .inspect>div+div{border-left:1px solid #ffffff1a}
  .head,.legend{display:flex;align-items:center;justify-content:space-between;gap:4px;min-width:0;color:var(--color-text-secondary);font-size:.8125rem;}
  .head {min-height:44px}
  h3{font-size:1rem;line-height:1.2;font-weight:600;color:var(--color-text-primary);margin:0;}
  select{font-size:.805rem;color:var(--color-text-primary);background:var(--color-nuit-surface);border-radius:6px;border:1px solid #ffffff2c;max-width:55%;height:44px;padding:0 .32rem;}
  .legend span{display:flex;align-items:center;gap:6px;}
  .legend{font-size:.765rem;font-variant-numeric:tabular-nums;flex-wrap:wrap;}
  i{display:inline-block;width:21px;flex:none}
  .legend .contact{width:9px;height:9px;border-radius:50%;border:2px solid white;}
  .positive,.negative{height:13px;border-radius:2px}
  .positive{background:radial-gradient(circle at center,#08090f 1.5px,transparent 1.8px) 0 0 / 7px 6.5px var(--color-neon-cyan)}
  .negative{background:repeating-linear-gradient(135deg,#a78bfa 0 4px,#08090f 4px 6px)}
  .bend{border-top:2px solid var(--color-neon-cyan)}
  .twist{border-top:2px dashed #a78bfa}
  .side{border-top:2px dotted var(--color-neon-amber)}
  .swatches{display:flex;flex-direction:column;justify-content:space-evenly;gap:.23rem;min-width:0;}
  .line{display:grid;grid-template-columns:5.8rem 1fr 2.5rem;align-items:center;font:500 .78rem/1.1 var(--font-mono);font-variant-numeric:tabular-nums;color:var(--color-text-primary);gap:.31rem;}
  .line span:last-child{text-align:right;color:var(--color-text-secondary)}
  .meter,.meter>div{height:7px;border-radius:2px;background:#ffffff14}
  .swatches p {color:var(--color-text-secondary);font-size:.85rem}
  @container room (max-width:875px){
    .inspect{grid-template-columns:1fr 1fr;grid-template-rows:minmax(172px,1fr) 118px}
    .inspect>div{padding:9px 14px;gap:.35rem;}
    .inspect>div.light{grid-column:1/-1;display:grid;grid-template-columns:minmax(105px,26%) 1fr;grid-template-rows:auto 1fr;gap:2px 9px;border-left:none;border-top:1px solid #ffffff1a;}
    .light .swatches{grid-row:1/-1;grid-column:2}
    .light .head,.light .legend{align-items:start;flex-direction:column;justify-content:center}
    .light .head{min-height:0}
    .light .legend{line-height:1.25}
    .light .head>span {display:none}
  }
  @container room (max-width:560px){
    .inspect{grid-template-columns:1fr;grid-template-rows:repeat(2,minmax(0,1fr)) 103px}
    .inspect>div{padding:5px 12px;grid-template-rows:44px minmax(30px,1fr) auto;gap:2px}
    .inspect>div+div{border-left:none;border-top:1px solid #ffffff1a}
    .inspect>div.light{padding:6px 12px;grid-template-columns:5.5rem 1fr;gap:0 9px;}
    .light .legend{font-size:.75rem}
    .light .line{font-size:.74rem;grid-template-columns:5.1rem 1fr 2.05rem}
    .meter,.meter>div{height:5px;}
  }
  .scope[data-focus]{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr);}
  .scope[data-focus=wave]>.material,.scope[data-focus=motion]>.sound,.scope[data-focus]>.light{display:none}
  .scope[data-focus]>div{border:0; padding:12px clamp(12px,2vw,24px);}
  .head h3{margin-right:auto;}
  .head select{min-width:44px;}
  .head .zoom{width:44px;height:44px;display:grid;place-content:center;border:0;border-radius:6px;background:transparent;color:var(--color-text-secondary);flex:none;cursor:pointer;}
  .head .zoom:hover,.head .zoom[aria-pressed=true]{color:var(--accent);background:#ffffff0e}
  @container room (max-width:371px){.head h3{font-size:.835rem;}.head select{max-width:46%;font-size:.775rem;}}
</style>
