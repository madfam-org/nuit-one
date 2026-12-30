/** The display applies finishes to the CAD surfaces. No image, geometry or
 * displacement is added. The local X axis follows the grain of each brace. */
export function finish(slug: string) {
  if (slug === 'guitar-saddle') return '';
  if (slug === 'guitar-rosette')
    return `
    float r=length(vWood.xy);
    float line=abs(fract(r*.67)-.5);
    float weave=.5+.5*cos(atan(vWood.y,vWood.x)*56.+r*1.4);
    diffuseColor.rgb *= .62+.52*weave+1.05*smoothstep(.33,.47,line);`;
  const grain =
    slug === 'guitar-rim' ? 'vec2(vWood.x+vWood.y,vWood.z)' : slug === 'guitar-bridge' ? 'vWood.yx' : 'vWood.xy';
  return `
    vec2 g=${grain};
    float slope=g.y+1.3*sin(.013*g.x+.07*g.y)+.29*sin(.045*g.x-.31*g.y);
    float figure=.046*sin(.27*g.y+.004*g.x)+.025*sin(.9*g.y-.012*g.x);
    float growth=2.3*slope+.8*sin(.51*slope);
    float detail=1.-smoothstep(1.,3.14,fwidth(growth));
    float band=pow(.5+.5*cos(growth),5.);
    float fibres=cos(11.1*slope+.1*g.x)*(1.-smoothstep(.9,3.14,fwidth(11.1*slope)));
    diffuseColor.rgb *= vec3(1.+figure+detail*(.026-.19*band)+.045*fibres);`;
}
