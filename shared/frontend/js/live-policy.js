// Parse complete JSON SSE frames, retaining unfinished frames across network chunks.
export function parseEvents(buffer){
 const events=[];let boundary;
 while((boundary=/\r?\n\r?\n/.exec(buffer))){
  const block=buffer.slice(0,boundary.index);buffer=buffer.slice(boundary.index+boundary[0].length);
  let type='message';const data=[];
  for(const line of block.split(/\r?\n/)){
   if(line.startsWith('event:'))type=line.slice(6).trim();
   else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));
  }
  if(data.length)try{events.push({type,data:JSON.parse(data.join('\n'))})}catch{}
 }
 return {events,buffer};
}
