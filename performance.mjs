const choices={cores:['auto','1','2','4','6','8'],texturequality:['0','1','2'],drawdistance:['100','200','500','1000'],density:['0','0.25','0.5','1'],lodscale:['0','0.25','0.5','1'],shadows:['0','1'],postfx:['0','1','2','3'],reflectionquality:['0','1','2','3'],grassquality:['0','1','2','3'],low:['1','0','auto']};
export function launchSettings(preset,overrides={}) {
 const q=new URLSearchParams(preset);q.set('fps','60');
 const render=overrides.render;
 if(['scale:0.25','scale:0.5','scale:0.75','scale:1'].includes(render)) {q.set('res','native');q.set('scale',render.split(':')[1]);}
 else if(['640x360','960x540','1280x720','1920x1080'].includes(render)){q.set('res',render);q.set('scale','1');}
 for(const [key,allowed]of Object.entries(choices))if(allowed.includes(overrides[key]))q.set(key,overrides[key]);
 return q;
}
