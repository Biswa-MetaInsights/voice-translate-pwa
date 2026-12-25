// Streaming sample-rate conversion. Integer phase preserves the exact duration
// across arbitrary capture chunk boundaries (including 44.1 kHz microphones).
// Area averaging reduces aliasing when downsampling; this is not a full FIR filter.
export function createPcmResampler(inputRate, outputRate=24000){
  if(!Number.isSafeInteger(inputRate)||inputRate<1||!Number.isSafeInteger(outputRate)||outputRate<1)throw new RangeError('invalid sample rate');
  let phase=0,sum=0;
  return samples=>{
    if(inputRate===outputRate)return samples;
    const out=new Float32Array(Math.floor((phase+samples.length*outputRate)/inputRate));
    let i=0;
    for(const raw of samples){
      const sample=Number.isFinite(raw)?raw:0;
      let remaining=outputRate;
      while(remaining){
        const take=Math.min(remaining,inputRate-phase);
        sum+=sample*take;phase+=take;remaining-=take;
        if(phase===inputRate){out[i++]=sum/inputRate;phase=0;sum=0;}
      }
    }
    return out;
  };
}
export function createTranscriptLedger(){
  const completed=new Set();
  return {
    has:id=>id!=null&&completed.has(id),
    mark(id){if(id!=null)completed.add(id)},
    clear(){completed.clear()}
  };
}
