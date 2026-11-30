// Validate deployment inputs before importing backend configuration or starting children.
export function deploymentConfig(input){
 const env={...input,HOST:'127.0.0.1',HTTPS_KEY:'',HTTPS_CERT:''};
 const port=Number(env.PORT||10000);
 if(!Number.isInteger(port)||port<1||port>65535)throw new Error('PORT must be 1 to 65535');
 delete env.PORT;
 env.STORE_PUBLIC_URL ||= env.RENDER_EXTERNAL_URL || 'http://store.localhost:'+port;
 env.DRIVER_PUBLIC_URL ||= 'http://driver.localhost:'+port;
 env.BROKER_PUBLIC_URL ||= 'http://broker.localhost:'+port;
 const ports={},routes=new Map();
 for(const [i,role] of ['store','driver','broker'].entries()){
  const key=role.toUpperCase(),url=new URL(env[key+'_PUBLIC_URL']);
  if(!['http:','https:'].includes(url.protocol)||url.pathname!=='/'||url.username||url.password||url.search||url.hash||routes.has(url.hostname))throw new Error(key+'_PUBLIC_URL must be an HTTP(S) origin with a distinct hostname');
  if(env.NODE_ENV==='production'&&(url.protocol!=='https:'||!input[key+'_PUBLIC_URL']&&!(role==='store'&&input.RENDER_EXTERNAL_URL)))throw new Error(key+'_PUBLIC_URL must be an explicit HTTPS origin in production');
  const internal=Number(env[key+'_PORT']||3001+i);
  if(!Number.isInteger(internal)||internal<1||internal>65535||Object.values(ports).includes(internal)||internal===port)throw new Error('App ports must be distinct valid ports');
  ports[role]=internal;env[key+'_PORT']=String(internal);routes.set(url.hostname,internal);
 }
 return {env,port,ports,routes};
}
