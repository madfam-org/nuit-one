<script lang="ts">
  import {onMount} from 'svelte';
  import {replaceState} from '$app/navigation';
  import {page} from '$app/state';
  import {limit,type Take} from '$lib/synesthesia/capture.js';
  import type {Catalogue,Instrument,Player} from '$lib/synesthesia/contract.js';
  import {defaults,type Gesture,isAerial,linkedGesture,settings,shareResponse,unique} from '$lib/synesthesia/gesture.js';
  import {audible,ended,frameAt, inspectAt,resting,sounding} from '$lib/synesthesia/inspection.js';
  import {actionFor, clamp,initial,note,playableName} from '$lib/synesthesia/keys.js';
  import {getCatalogue,getPlayer, getProgram} from '$lib/synesthesia/load.js';
  import {Performance} from '$lib/synesthesia/performance.js';
  import HandPath from './HandPath.svelte';
  import Icon from './Icon.svelte';
  import Keys from './Keys.svelte';
  import Library from './Library.svelte';
  import Measurements from './Measurements.svelte';
  import Scope from './Scope.svelte';
  import Settings from './Settings.svelte';
  import Transport from './Transport.svelte';

  let library=$state<Library>();
  let root:HTMLElement;
  let lang=$state<'es'|'en'>('en');
  let collection=$state.raw<Catalogue>();
  let selected=$state.raw<Instrument>();
  let player=$state.raw<Performance>();
  let api=$state.raw<Player>();
  let sample=$state.raw<Take>();
  let history=$state.raw<Take[]>([]);
  let companions=$state.raw<ReturnType<typeof sounding>>([]);
  let gesture=$state<Gesture>();
  let from=$state(0);
  let fault=$state<''|'fetch'|'worker'|'render'|'sound'>('');
  let absent=$state(false);
  let inspect=$state(false);
  let full=$state(false);
  let tune=$state(false);
  let frozen=$state(false);
  let running=$state(false);
  let active=$state(false);
  let reduced=$state(false);
  let frame=$state(0);
  let speed=$state(1/250);
  let volume=$state(.82);
  let job:AbortController;
  let raf=0,last=-1;
  let initialFrame=0,started=0;
  const es=$derived(lang==='es');
  const net=$derived(player?.program.instrument);
  const aerial=$derived(!!net&&isAerial(net));
  const hand=$derived(aerial&&sample&&api?api.sweepAt(sample.voice,frame/sample.voice.c.rate):null);
  const pitch=$derived(sample&&api?api.pitchColour(hand?.hz??sample.voice.f0):null);
  const label=$derived(sample?playableName(sample.voice.port,lang):'');
  const empty=$derived(!!sample&&!sample.preview&&limit(sample)===0);
  const action=$derived(net?actionFor(net,gesture?.technique,sample?.port):'play');
  const caption=$derived((es?{strike:'Golpear',pluck:'Pulsar',bow:'Tocar',play:'Tocar',shake:'Agitar'}:{strike:'Strike',pluck:'Pluck',bow:'Bow',play:'Play',shake:'Shake'})[action]);
  // The readout describes the captured note. The button names the next note.
  const nextPitch=$derived(sample&&api&&gesture
    ? api.pitchColour(sample.voice.f0*gesture.reference/440/2**(sample.voice.c.tune/1200)) : null);
  const playLabel=$derived(aerial&&net&&gesture
    ? gesture.target===null?caption+' '+net.ports[from].label[lang]:(es?'Tocar barrido':'Play sweep')
    : caption+' '+(nextPitch?note(nextPitch.note):''));
  const title=$derived(es?'Sinestesia':'Synesthesia');
  const transportState=$derived(empty?(es?'Sin audio':'No audio'):frozen?running?(es?'Reproducción':'Replay'):(es?'En pausa':'Frozen'):
    active?(es?'En vivo':'Live'):sample?.preview?(es?'Vista previa':'Preview'):(es?'Último gesto':'Last gesture'));

  function url(slug:string,port?:number) {
    const dest=new URL(location.href);
    dest.searchParams.set('instrument',slug);
    // A frozen or historical strike keeps its own drive. The controls
    // may already describe the player's next strike.
    const air=sample?Math.round((sample.voice.c.airRise??0)*1000):gesture?.airRiseMs;
    if(air)dest.searchParams.set('air',String(air));
    else dest.searchParams.delete('air');
    shareResponse(dest.searchParams,sample?.voice);
    if(inspect)dest.searchParams.set('view','inspect');else dest.searchParams.delete('view');
    if(port===undefined)dest.searchParams.delete('port');
    else dest.searchParams.set('port',String(port));
    publish(dest);
  }
  function publish(dest:URL){
    if(es)dest.searchParams.set('lang','es');else dest.searchParams.delete('lang');
    replaceState(dest,page.state);
  }
  function language(){
    lang=es?'en':'es';
    // A failed or pending download has no preview yet. Keep the requested
    // position and drive intact for the next attempt.
    if(selected&&sample)url(selected.slug,sample.port);
    else publish(new URL(location.href));
  }
  function disconnect(){
    job?.abort();
    cancelAnimationFrame(raf);raf=0;
    player?.close();
    player=undefined;sample=undefined;history=[];companions=[];
    gesture=undefined;active=false;frozen=false;running=false;frame=0;fault='';
  }
  async function load(row?:Instrument){
    disconnect();
    job=new AbortController();
    const {signal}=job;
    const query=new URLSearchParams(location.search);
    try{
      if(!collection){
        const data=await getCatalogue(signal);
        if(signal.aborted)return;
        collection=data;
      }
      const request=row?.slug??unique(query,'instrument');
      const match=collection.instruments.find(r=>r.slug===request);
      absent=(!row&&query.getAll('instrument').length>1)||(!!request&&!match);
      const item=match??collection.instruments.find(r=>r.slug==='classical-guitar')??collection.instruments[0];
      selected=item;
      if(row)url(item.slug);
      const [program,runtime]=await Promise.all([getProgram(item,signal),getPlayer()]);
      if(signal.aborted)return;
      api=runtime;
      const model=program.instrument;
      const key=unique(query,'port');
      const port=!row&&!absent&&key&&/^\d+$/.test(key)&&Number(key)<model.ports.length?Number(key):initial(model);
      gesture=row||absent?defaults(model):linkedGesture(model,query,port);
      from=port;
      const engine=new Performance(program,runtime,{
        ready(take){
          if(signal.aborted)return;
          sample=take;
          frame=resting(take);
        },
        onset(take){
          if(signal.aborted)return;
          history=engine.history.slice();
          sample=take;
          active=true;frame=reduced?resting(take):0;
          animate();
        },
        updated(take){if(reduced&&sample===take&&!frozen)frame=resting(take)},
        error(kind){if(!signal.aborted)fault=kind}
      },{port,settings:settings(gesture,gesture.effort,port)});
      engine.setVolume(volume);
      player=engine;
    }catch{
      if(!signal.aborted)fault='fetch';
    }
  }
  onMount(()=>{
    const params=new URLSearchParams(location.search);
    lang=params.get('lang')==='es'?'es':'en';
    inspect=params.get('view')==='inspect';
    const m=matchMedia('(prefers-reduced-motion: reduce)');
    function motion(){reduced=m.matches;if(reduced&&running)pause()}
    motion();m.addEventListener('change',motion);
    void load();
    return ()=>{m.removeEventListener('change',motion);disconnect()};
  });

  function animate(){if(!raf)raf=requestAnimationFrame(paint)}
  function paint(ms:number){
    raf=0;
    if(!player||!sample)return;
    if(ms-last<30&&last>0){animate();return;}
    last=ms;
    if(frozen){
      if(!running)return;
      const at=audible(speed)?player.playhead():frameAt(sample,initialFrame,ms-started,speed);
      const end=limit(sample);
      if(at===null||at>=end){pause();frame=end;return;}
      frame=at;
    }else if(active){
      const now=player.now;
      const done=ended(sample,now);
      frame=reduced||done?resting(sample):inspectAt(sample,now);
      companions=reduced||inspect?[]:sounding(history,sample,now);
      if(done&&!companions.length){active=false;return;}
    }else return;
    animate();
  }

  function play(port:number,key:string,velocity:number){
    if(!player||!gesture||!sample||fault==='worker')return;
    if(frozen)live();
    fault='';
    if(aerial){
      from=port;
      if(gesture.target===from)gesture.target=null;
    }
    player.strike(port,key,settings(gesture,velocity,port));
  }
  function one(){
    if(!sample||!gesture)return;
    play(aerial?from:sample.port,'listen',gesture.effort);
  }
  function freeze(){
    if(!sample||!player)return;
    const at=inspectAt(sample,player.now);
    player.freeze();
    // Trimming can change the available samples without moving the cursor.
    // Refresh even at frame zero so the plots cannot show unsounded audio.
    sample={...sample};
    history=player.history.filter(s=>limit(s)>0);
    active=false;frozen=true;running=false;companions=[];
    frame=clamp(at,0,limit(sample));
    if(selected)url(selected.slug,sample.port);
  }
  function pause(){
    player?.stopReplay();
    running=false;
  }
  function live(){
    pause();frozen=false;
    if(sample)frame=resting(sample);
  }
  function go(){
    if(!player||!sample)return;
    if(running){pause();return;}
    if(frame>=limit(sample))frame=0;
    initialFrame=frame;
    started=performance.now();
    try{
      running=audible(speed)?player.replay(sample,frame,speed):true;
      animate();
    }catch{fault='sound'}
  }
  function pick(id:number){
    pause();
    const next=history.find(s=>s.id===id);
    if(next){
      sample=next;frame=resting(next);
      if(selected)url(selected.slug,next.port);
    }
  }
  function seek(i:number){pause();frame=i}
  function setSpeed(value:number){
    const resume=running;
    pause();speed=value;
    if(resume)go();
  }
  function key(event:KeyboardEvent){
    if(event.defaultPrevented||event.isComposing||event.altKey||event.metaKey||event.ctrlKey||event.repeat)return;
    const target=event.target as HTMLElement;
    if(target.closest?.('input,textarea,select,dialog,[contenteditable=true]'))return;
    if(event.key==='Escape'){
      if(tune)tune=false;
      else if(full)full=false;
      else if(frozen)live();
    }
    if(event.code==='Space'&&sample&&!target.closest?.('button,a,summary')){
      event.preventDefault();
      if(empty)one();else if(frozen)go();else if(active||!sample.preview)freeze();else one();
    }
  }
  // Keep keyboard focus in the instrument when the chrome is hidden.
  $effect(()=>{
    if(!full)return;
    const others:HTMLElement[]=[];
    let child:HTMLElement|null=root;
    while(child?.parentElement&&child!==document.body){
      for(const el of child.parentElement.children){
        if(el!==child&&el instanceof HTMLElement&&!el.inert){el.inert=true;others.push(el);}
      }
      child=child.parentElement;
    }
    return ()=>{for(const el of others)el.inert=false};
  });
</script>

<svelte:window onkeydown={key}/>
<svelte:head>
  <title>{title} · Nuit One</title>
  <link rel="modulepreload" href="/instruments/playing/gesture.mjs"/>
  <link rel="modulepreload" href="/instruments/player/perform.mjs"/>
  <link rel="modulepreload" href="/instruments/player/audio.mjs"/>
  <link rel="modulepreload" href="/instruments/player/motion.mjs"/>
</svelte:head>
<section class="session" class:full bind:this={root} {lang} aria-labelledby="instrument-title">
  <div class="room">
    <header>
      <h1 id="instrument-title">{title}</h1>
      {#if selected&&collection}
        <button class="picker" aria-haspopup="dialog" onclick={()=>library?.open()}>
          <span>{selected.name[lang]}</span><Icon name="down" size={16}/>
        </button>
        <Library bind:this={library} catalogue={collection} {lang} {selected} choose={row=>void load(row)}/>
      {/if}
      <div class="options">
        <button class="icon" aria-label={es?'Cambiar a inglés':'Switch to Spanish'} onclick={language}>{es?'EN':'ES'}</button>
        <button class="tune" aria-expanded={tune} disabled={!sample} aria-label={es?'Ajustar sonido':'Shape sound'} onclick={()=>tune=!tune}>
          <Icon name="tune"/><span>{es?'Ajustar':'Shape'}</span>
        </button>
        <button class="icon" aria-label={full?(es?'Salir de la vista amplia':'Exit immersive view'):(es?'Vista inmersiva':'Immersive view')}
          aria-pressed={full} onclick={()=>full=!full}>
          <Icon name={full?'narrow':'widen'}/>
        </button>
      </div>
    </header>
    {#if absent}
      <div class="message" role="status">
        {es?'Ese instrumento todavía no está disponible. Puedes tocar la guitarra.':'That instrument is still in review. Try the guitar while you wait.'}
        <button onclick={()=>absent=false} aria-label={es?'Cerrar':'Dismiss'}><Icon name="close"/></button>
      </div>
    {/if}
    {#if fault}
      <div class="message" role="alert">
        {fault==='sound'?(es?'Activa el audio en tu navegador y toca de nuevo.':'Allow sound in your browser and play again.'):
          fault==='fetch'?(es?'No se pudo verificar el instrumento.':'Couldn’t verify this instrument.'):
          (es?'Se interrumpió la síntesis.':'Sound synthesis stopped.')}
        <button onclick={()=>void load()}>{es?'Reintentar':'Retry'}</button>
      </div>
    {/if}
    {#if sample&&api&&player&&selected&&net&&gesture&&collection&&pitch}
      {#if tune}<Settings {net} {api} port={sample.port} {lang} bind:g={gesture} {volume} setVolume={v=>{volume=v;player?.setVolume(v)}}/>{/if}
      <div class="stage">
        <div class="visual" class:inspect>
          <Scope {sample} {api} {frame} {inspect} {lang} {companions} {full}/>
          {#if !inspect}
            <div class="readout">
              <div class="note">
                <i style:background={`hsl(${pitch.hue} 90% 70%)`}></i>
                <b>{note(pitch.note)}</b><span>{pitch.hz.toFixed(2)} Hz</span>
              </div>
              <span>{transportState}</span>
            </div>
          {/if}
        </div>
        <div class="bar">
          <button class="primary" onclick={()=>empty?one():frozen?live():sample?.preview?one():freeze()}>
            {#if frozen&&!empty}
              <Icon name="live"/>{es?'En vivo':'Go live'}
            {:else if !sample.preview&&!empty}
              <Icon name="pause"/>{es?'Pausar':'Freeze'}
            {:else}
              <Icon name="play" size={16}/>{playLabel}
            {/if}
          </button>
          {#if !frozen&&!active&&!sample.preview}
            <button class="again" aria-label={playLabel} onclick={one}><Icon name="play"/><span>{playLabel}</span></button>
          {/if}
          <span class="description">{label}</span>
          <label class="volume">{es?'Volumen':'Volume'}
            <input type="range" min="0" max="1" step=".01" value={volume} oninput={e=>{volume=e.currentTarget.valueAsNumber;player?.setVolume(volume)}}/>
          </label>
          <div class="switch">
            <button aria-pressed={!inspect} onclick={()=>inspect=false}><Icon name="colour"/>{es?'Color':'Colour'}</button>
            <button aria-pressed={inspect} onclick={()=>inspect=true}><Icon name="wave"/>{es?'Inspección':'Inspect'}</button>
          </div>
        </div>
        {#if aerial&&hand}
          <HandPath {net} {lang} bind:g={gesture} bind:from {hand}/>
        {/if}
        {#if empty}
          <p class="caption" role="status">{es?'El audio aún no había empezado. Toca otra vez y espera a oír la nota antes de pausar.':'Audio hadn’t started yet. Play again and wait for the sound before freezing.'}</p>
        {:else if frozen}
          <Transport hz={pitch.hz} {sample} {history} {lang} {frame} {speed} {running} {pick} {go} {setSpeed} {seek}/>
        {/if}
      </div>
      {#snippet guidance()}
        <p class="caption guidance">{es?'Movimiento reducido. Pausa para ver cada muestra.':'Reduced motion. Freeze to step through samples.'}</p>
      {/snippet}
      {#if reduced&&!frozen&&!inspect}{@render guidance()}{/if}
      {#if aerial&&!frozen}
        <HandPath {net} {lang} bind:g={gesture} bind:from hand={null}/>
      {/if}
      {#key net.origin.slug}
        <Keys {net} {lang} current={sample.port} disabled={!!fault} {play} lift={key=>player?.lift(key)} strength={gesture.effort}/>
      {/key}
      {#if reduced&&!frozen&&inspect}{@render guidance()}{/if}
      <Measurements program={player.program} data={collection} item={selected} {sample} {api} {frame} {lang} available={!active&&!empty}/>
    {:else if !fault}
      <div class="waiting" role="status">{es?'Preparando el instrumento…':'Preparing the instrument…'}</div>
    {/if}
  </div>
</section>

<style>
  .session{--accent:var(--color-neon-cyan);--line:#ffffff20;position:relative;max-width:1720px;margin-inline:auto;color:var(--color-text-primary);padding:0 clamp(1rem,2.4vw,2.65rem) 3rem;}
  .session.full{position:fixed;inset:0;z-index:70;max-width:none;overflow-y:auto;overscroll-behavior:contain;background:var(--color-nuit-base);padding-inline:2.1vw;}
  .room{container:room / inline-size;min-width:0;}
  header,.options,.bar,button,.note,.switch,.volume,.message{display:flex;align-items:center;}
  header{min-height:78px;gap:clamp(.75rem,2vw,1.7rem);}
  h1{margin:0;font-size:clamp(1.25rem,2.2vw,1.5rem);font-weight:650;line-height:1.2;letter-spacing:-.025em;}
  button{gap:.55rem;justify-content:center;font-size:.875rem;font-weight:520;cursor:pointer;min-height:44px;padding:0 .85rem;line-height:1.23;color:inherit;border-radius:8px;background:none;border:1px solid transparent;}
  button:disabled{opacity:.5;cursor:wait;}
  button:enabled:hover{background:#ffffff0e;}
  button:enabled:active{background:#ffffff1d;}
  .picker{margin-right:auto;border-color:var(--line);min-width:0;text-align:left;}
  .picker span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .picker :global(svg){flex:none}
  .options{margin-left:auto;gap:.25rem;}
  .options .icon{font-size:.8125rem;width:44px;padding:0;color:var(--color-text-secondary);}
  .options button[aria-expanded=true],.icon[aria-pressed=true]{background:var(--color-nuit-elevated);color:var(--accent)}
  .tune{color:var(--color-text-secondary);}
  .stage,.waiting{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#08090f;}
  .visual,.waiting{position:relative;height:clamp(260px,calc(100svh - 506px),55svh);}
  .visual.inspect{min-height:275px;}
  .full .visual{height:clamp(340px,68svh,1080px);}
  .readout{display:flex;align-items:center;justify-content:space-between;position:absolute;inset:0 0 auto;pointer-events:none;gap:1rem;padding:1.2rem 1.4rem 2.7rem;font-size:.85rem;font-weight:500;background:linear-gradient(#080910ba,transparent);}
  .note{gap:.75rem;}
  .note b{font-weight:580;font-size:1.25rem;letter-spacing:-.015em;}
  .note span{color:var(--color-text-primary);font:500 .83rem var(--font-mono);}
  .note i{display:inline-block;width:.61rem;height:.61rem;border-radius:50%;}
  .bar{border-top:1px solid var(--line);background:var(--color-nuit-surface);gap:.8rem;padding:.62rem .72rem;}
  .description{font-size:.85rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
  .bar .primary{font-weight:640;min-width:7.6rem;background:var(--accent);color:var(--color-nuit-base);flex:none;}
  .primary:enabled:hover{background:#1af7ff;}
  .primary:enabled:active{background:#00d4dd;}
  .volume{margin-left:auto;gap:.6rem;color:var(--color-text-secondary);font-size:.79rem;}
  .volume input{width:clamp(64px,7vw,116px);height:44px;accent-color:var(--accent);cursor:pointer;}
  /* Native dark tracks disappear on the practice surface in mobile WebKit.
     Keep the 44px touch area and leave the separate freeze scrubber alone. */
  @media (forced-colors:none) {
    .session :global(:is(.sliders,.volume) input[type=range]){
      appearance:none;background:transparent;--handle:var(--color-text-primary);
    }
    .session :global(:is(.sliders,.volume) input[type=range]:is(:hover,:focus-visible,:active)){
      --handle:var(--accent);
    }
    .session :global(:is(.sliders,.volume) input[type=range]::-webkit-slider-runnable-track){
      background:var(--color-text-muted);height:4px;border-radius:2px;
    }
    .session :global(:is(.sliders,.volume) input[type=range]::-moz-range-track){
      background:var(--color-text-muted);height:4px;border-radius:2px;
    }
    .session :global(:is(.sliders,.volume) input[type=range]::-webkit-slider-thumb){
      appearance:none;margin-top:-6px;width:16px;height:16px;background:var(--handle);border-radius:50%;
    }
    .session :global(:is(.sliders,.volume) input[type=range]::-moz-range-thumb){
      width:16px;height:16px;background:var(--handle);border-radius:50%;border:none;
    }
  }
  .switch{padding:3px;background:var(--color-nuit-base);border-radius:8px;}
  .switch button{color:var(--color-text-secondary);min-height:44px;font-size:.85rem;}
  .switch button[aria-pressed=true]{background:color-mix(in srgb,var(--color-nuit-elevated),var(--color-text-primary) 9%);color:white;}
  .waiting{display:grid;place-items:center;color:var(--color-text-secondary);}
  .message,.caption{color:var(--color-text-secondary);font-size:.9rem;padding:.55rem 0;gap:1rem;justify-content:space-between;}
  .message button{border-color:var(--line);color:var(--color-text-primary)}
  .session :global(:focus-visible){outline:2px solid var(--accent);}
  .session :global([data-port]:focus-visible){outline-offset:-3px;}
  /* Share the guitar studio's field sizing. Native menu buttons can shrink
     to 22px in WebKit even when a minimum height is set. */
  section.session .room :global(select){
    color-scheme:dark;
    appearance:none;
    height:44px;
    padding-right:1.55rem;
    background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);
    background-repeat:no-repeat;
    background-size:5px 5px;
    background-position:right 13px center,right 8px center;
    text-overflow:ellipsis;
  }
  @media(forced-colors:active){
    section.session .room :global(select){appearance:auto;background-image:none;}
  }
  @container room (max-width:875px){
    .volume{display:none}
    .switch{margin-left:auto;}
    .visual.inspect{min-height:330px;}
    .again{min-width:44px;padding:0 .4rem;}
    .again span{display:none}
    .description{max-width:17ch;}
    .bar{gap:.5rem}
    .options{gap:0}
  }
  @container room (max-width:685px) {
    header{margin:0;padding:.55rem 0 .65rem;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.2rem;}
    .picker{grid-row:2;grid-column:1/-1;justify-content:space-between;width:100%;padding:0 .76rem;}
    .options{grid-column:2;grid-row:1;}
    .tune{padding:0;width:44px;}
    .tune span,.description{display:none;}
    .visual:not(.inspect){height:clamp(205px,calc(100svh - 592px),43svh);}
    .full .visual:not(.inspect){height:64svh;}
    .bar{gap:.22rem;padding:.38rem;}
    .bar .primary{padding:0 .63rem;gap:.34rem;min-width:6.3rem;font-size:.86rem;}
    .switch button{min-height:44px;padding-inline:.6rem;gap:.35rem;}
    .readout{padding:.66rem .9rem 2rem;font-size:.8125rem;}
    .note{gap:.45rem;}
    .note b{font-size:1.14rem;}
    .note span{font-size:.76rem;}
  }
  @media (prefers-reduced-motion:reduce) {
    @container room (max-width:685px) {
      .visual:not(.inspect){height:clamp(158px,calc(100svh - 660px),36svh);}
    }
  }
  @container room (max-width:560px) {
    .visual.inspect{min-height:clamp(320px,calc(100svh - 418px),424px);}
    .guidance{font-size:.8125rem;line-height:1.4;padding:.36rem 0;}
    .switch :global(svg){display:none;}
    .switch button{font-size:.815rem;padding-inline:.53rem;}
  }
  @container room (max-width:332px){
    .switch button,.bar .primary{padding-inline:.41rem;font-size:.78rem;}
    .bar .primary{min-width:5rem;}
    .bar .primary :global(svg){display:none;}
    .again{padding-inline:.16rem;}
  }
  @media(max-width:560px){
    .session{padding-inline:.78rem;padding-bottom:1.6rem;}
  }
</style>
