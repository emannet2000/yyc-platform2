/** Run a handler and turn thrown {status,message} errors into JSON error replies. */
export async function send(reply,fn){
  try{return await fn()}
  catch(e){
    if(!e.status)reply.log.error(e);
    return reply.code(e.status||500).send({error:e.status?e.message:'Server error'});
  }
}

export const fail=(status,message)=>Object.assign(new Error(message),{status});
