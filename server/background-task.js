"use strict";

// An HTTP listener owns these tasks. Importing the Express app does not run
// customer automation; stopping the listener cancels future work.
function createBackgroundTask({name,run,intervalMs,initialDelayMs=null,isAvailable=()=>true,logger=console}){
 let timer=null,initial=null,active=null,running=false;
 function tick(){
  if(!running||!isAvailable()||active)return active;
  const task=Promise.resolve().then(()=>{if(running&&isAvailable())return run();})
   .catch(error=>logger.warn("["+name+"]",error.message))
   .finally(()=>{if(active===task)active=null;});
  active=task;
  return task;
 }
 function start(){
  if(running)return false;
  running=true;timer=setInterval(tick,intervalMs);timer.unref?.();
  if(initialDelayMs!==null){initial=setTimeout(()=>{initial=null;void tick();},initialDelayMs);initial.unref?.();}
  return true;
 }
 function stop(){
  running=false;
  if(timer)clearInterval(timer);
  if(initial)clearTimeout(initial);
  timer=null;initial=null;
  return active||Promise.resolve();
 }
 return {start,stop,tick,status:()=>({running,in_flight:Boolean(active)})};
}
module.exports={createBackgroundTask};
