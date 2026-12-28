// Browser feedback only; operating-system volume and haptic support remain user/device controlled.
export function createScanFeedback({
 audioContext=()=>new (globalThis.AudioContext||globalThis.webkitAudioContext)(),
 vibrate=pattern=>globalThis.navigator?.vibrate?.(pattern)
}={}){
 let ctx, active=[];
 function prime(){
  try{
   if(!ctx||ctx.state==='closed')ctx=audioContext();
   if(ctx.state==='suspended')ctx.resume()?.catch(()=>{});
  }catch{}
 }
 function play(ok){
  if(!ok){try{vibrate([440,120,440]);}catch{}}
  prime();
  if(!ctx)return;
  try{
   // Avoid stacking multiple loud signals when scans arrive in quick succession.
   for(const o of active){try{o.stop();}catch{}}
   active=[];
   const start=ctx.currentTime+.015;
   const pulses=ok?[[0,.15,1047,.12]]:[[0,.35,660,.48],[.47,.35,480,.48]];
   for(const [offset,duration,frequency,volume] of pulses){
    const o=ctx.createOscillator(),g=ctx.createGain(),from=start+offset,to=from+duration;
    o.type='sine';o.frequency.value=frequency;o.connect(g);g.connect(ctx.destination);
    // Short ramps avoid clicks while retaining a distinct, louder rejection sound.
    g.gain.setValueAtTime(0,from);g.gain.linearRampToValueAtTime(volume,from+.015);
    g.gain.setValueAtTime(volume,to-.025);g.gain.linearRampToValueAtTime(0,to);
    active.push(o);
    o.onended=()=>{active=active.filter(x=>x!==o);try{o.disconnect();g.disconnect();}catch{}};
    o.start(from);o.stop(to);
   }
  }catch{}
 }
 return {prime,play};
}
