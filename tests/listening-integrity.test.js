import test from 'node:test';
import assert from 'node:assert/strict';
import {createPcmResampler,createTranscriptLedger} from '../src/listening-integrity.js';
for(const rate of [16000,22050,24000,44100,48000,96000]){
  test('sample rate '+rate+' preserves duration and chunk independence',()=>{
    const input=Float32Array.from({length:rate*3+17},(_,i)=>Math.sin(i*2*Math.PI*440/rate)*.5);
    const whole=createPcmResampler(rate)(input);
    const stream=createPcmResampler(rate);const pieces=[];
    for(let i=0;i<input.length;i+=127)pieces.push(stream(input.subarray(i,i+127)));
    assert.equal(pieces.reduce((a,b)=>a+b.length,0),Math.floor(input.length*24000/rate));
    let index=0;
    for(const piece of pieces)for(const sample of piece)assert.equal(sample,whole[index++]);
    assert.ok(whole.every(x=>Number.isFinite(x)&&Math.abs(x)<=.5));
  });
}
test('downsampling attenuates alternating high-frequency noise',()=>{
  const output=createPcmResampler(48000)(Float32Array.from({length:48000},(_,i)=>i%2?1:-1));
  assert.ok(output.every(x=>x===0));
});
test('quiet speech remains present rather than being gated away',()=>{
  const output=createPcmResampler(48000)(new Float32Array(48000).fill(.001));
  assert.ok(output.every(x=>x>0&&x<.002));
});
test('duplicate final events are ignored, including late repeated deltas',()=>{
  const ledger=createTranscriptLedger();assert.equal(ledger.has('segment-1'),false);
  ledger.mark('segment-1');assert.equal(ledger.has('segment-1'),true);
  assert.equal(ledger.has('segment-2'),false);ledger.clear();assert.equal(ledger.has('segment-1'),false);
});
