'use strict';

// Controlled replay. Old confirmations are deliberately interleaved with
// current observations to test recovery without a live projection session.
const steps = [
  ['Request map',1,'requestStream'],
  ['Start projection',1,'projection','INITIALIZING_STREAM'],
  ['Stream reported',1,'projection','STREAMING'],
  ['Video valid',1,'channel','VALID'],
  ['Confirm crop',1,'crop',true],
  ['Resize',2,'resizeStream'],
  ['Late crop from first view',1,'crop',true],
  ['New video valid',2,'channel','VALID'],
  ['New stream reported',2,'projection','STREAMING'],
  ['Confirm new crop',2,'crop',true],
  ['Channel error',2,'channel','CHANNEL_ERROR'],
  ['Late video after error',2,'channel','VALID'],
  ['Request again',3,'requestStream'],
  ['Confirm new view',3,'crop',true],
  ['Projection restored',3,'projection','STREAMING'],
  ['Video restored',3,'channel','VALID'],
  ['Stop projection',3,'stopStream'],
  ['Late crop after stop',3,'crop',true]
];

function replay(Projection, index) {
  if (!Number.isInteger(index) || index<1 || index>steps.length) return null;
  const model = new Projection();
  for (const [,generation,kind,value] of steps.slice(0,index))
    model.observe({generation,kind,value});
  return {...model.snapshot(),index,total:steps.length,title:steps[index-1][0]};
}

module.exports={replay,steps};
