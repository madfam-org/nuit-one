<script lang="ts">
  import { inputs } from '../../guitar/acoustics/instrument.js';
  import type { Mode } from '../../guitar/acoustics/plate.js';
  import maps from '../../guitar/acoustics/shapes.json';

  interface Props { mode:Mode; rocking:boolean; moving:boolean; }
  const {mode,rocking,moving}:Props=$props();
  let top:HTMLCanvasElement;
  let back:HTMLCanvasElement;
  const {bounds,width,height}=maps;
  const [x0,y0,x1,y1]=bounds;
  const n=width*height;
  const dark=[33,38,56], cyan=[0,245,255], violet=[167,139,250];

  /** Both plates share one amplitude scale. The plotting sign indicates
   * travel along the guitar's z axis, including when the back moves. */
  function field(part:'top'|'rock'|'back',start:number,m:Mode) {
    const pixels=atob(maps[part].pixels);
    const result=new Float64Array(n);
    for(const [i,scale] of maps[part].scale.entries()){
      const amplitude=scale*m.weights[start+i]*(m.drive<0?-1:1);
      for(let j=0;j<n;j++){
        const sample=pixels.charCodeAt(i*n+j);
        result[j]+=amplitude*(sample>127 ? sample-256:sample);
      }
    }
    return result;
  }

  function surface(canvas:HTMLCanvasElement,values:Float64Array,peak:number,front:boolean) {
    const mask=new Path2D(front?maps.paths.soundboard:maps.paths.back);
    const ctx=canvas.getContext('2d');
    if(!ctx) return ()=>{};
    const image=document.createElement('canvas');
    image.width=width;
    image.height=height;
    const field=image.getContext('2d');
    if(!field) return ()=>{};
    const pixels=field.createImageData(width,height);
    for(let i=0;i<n;i++){
      const v=values[i]/peak;
      const tone=v>=0?cyan:violet;
      for(let k=0;k<3;k++) pixels.data[i*4+k]=dark[k]+(tone[k]-dark[k])*Math.abs(v)**.73;
      pixels.data[i*4+3]=255;
    }
    field.putImageData(pixels,0,0);
    // The projected field above is stationary. Rows of the displacement
    // grid below move at a deliberately slow, common phase.
    return (phase:number)=>{
      const w=x1-x0,h=y1-y0, dx=w/(width-1),dy=h/(height-1);
      const scale=canvas.width/(w+12);
      ctx.resetTransform();
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.translate(canvas.width/2,canvas.height/2);
      ctx.scale(scale,-scale);
      ctx.translate(-(x0+x1)/2,-(y0+y1)/2);
      ctx.save();
      ctx.clip(mask,'evenodd');
      ctx.save();
      ctx.scale(1,-1);
      ctx.drawImage(image,x0-dx/2,-y1-dy/2,w+dx,h+dy);
      ctx.restore();
      ctx.lineWidth=1.15;
      for(let j=1;j<height;j+=2){
        ctx.beginPath();
        for(let i=0;i<width;i++){
          const sample=values[j*width+i]/peak;
          ctx.lineTo(x0+i*dx,y1-j*dy+sample*phase*30);
        }
        ctx.strokeStyle='rgba(228,246,255,.54)';
        ctx.stroke();
      }
      ctx.fillStyle='rgba(12,14,24,.42)';
      for(const [name, d] of Object.entries(maps.paths)){
        if(name.startsWith('brace_') && name.startsWith('brace_back_')!==front) ctx.fill(new Path2D(d));
      }
      if(front){
        ctx.strokeStyle='rgba(255,255,255,.85)';
        ctx.lineWidth=1.35;
        ctx.stroke(new Path2D(maps.paths.bridge));
      }
      ctx.restore();
      ctx.strokeStyle='#97a4ba';
      ctx.lineWidth=1.6;
      ctx.stroke(mask);
    };
  }

  $effect(()=>{
    if(!top || !back || maps.twin_sha256!==inputs.geometry.twin_sha256)return;
    const face=field(rocking?'rock':'top',rocking?0:1,mode);
    const rear=rocking?new Float64Array(n):field('back',1+inputs.body.top.hz.length,mode);
    const peak=Math.max(...face.map(Math.abs),...rear.map(Math.abs),1e-9);
    const drawTop=surface(top,face,peak,true);
    const drawBack=surface(back,rear,peak,false);
    const draw=(phase:number)=>{drawTop(phase);drawBack(phase);};
    draw(1);
    if(!moving)return;
    let raf=0;
    const start=performance.now();
    function tick(time:number){
      draw(Math.cos((time-start)*Math.PI/1000));
      raf=requestAnimationFrame(tick);
    }
    raf=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(raf);
  });
</script>

<div class="fields" role="img" aria-label={`Predicted displacement at ${mode.hz.toFixed(1)} hertz. ${rocking?'The two sides of the top move oppositely. The rear is stationary in this model.':'The soundboard and back share one scale.'}`}>
  <figure><canvas width="760" height="590" bind:this={top}></canvas><figcaption>Soundboard</figcaption></figure>
  <figure><canvas width="760" height="590" bind:this={back}></canvas><figcaption>Back{rocking?' · held still':''}</figcaption></figure>
</div>
<style>
  .fields{display:flex;align-items:center;justify-content:center;gap:3%;height:100%;width:100%;padding:.625rem;}
  figure{margin:0;width:47%;min-width:0;max-height:100%;text-align:center;}
  canvas{display:block;width:100%;max-height: min(29vw, 18rem);object-fit:contain;}
  figcaption{font-size:.8125rem;color:var(--soft);margin:.375rem 0 0;}
  @media (max-width: 720px){.fields{padding:.375rem;gap:1%;} figure{width:49%}canvas{max-height:42vw;} figcaption{font-size:.75rem;}}
</style>
