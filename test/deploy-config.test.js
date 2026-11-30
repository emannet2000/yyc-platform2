import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deploymentConfig} from '../deploy/config.js';
const config={NODE_ENV:'production',RENDER_EXTERNAL_URL:'https://store.example.test',DRIVER_PUBLIC_URL:'https://driver.example.test',BROKER_PUBLIC_URL:'https://broker.example.test'};
test('deployment derives the Render store URL before loading production configuration',()=>{
 const result=deploymentConfig(Object.freeze(config));assert.equal(result.env.STORE_PUBLIC_URL,config.RENDER_EXTERNAL_URL);assert.equal(result.env.PORT,undefined);assert.equal(result.env.HOST,'127.0.0.1');assert.equal(result.ports.driver,3002);
});
test('deployment refuses unsafe origins, missing HTTPS domains and conflicting ports',()=>{
 for(const value of ['http://driver.example.test','https://driver.example.test/path','https://driver.example.test?query=1','https://user:pass@driver.example.test','https://store.example.test'])assert.throws(()=>deploymentConfig({...config,DRIVER_PUBLIC_URL:value}));
 assert.throws(()=>deploymentConfig({...config,DRIVER_PUBLIC_URL:undefined}));
 for(const value of ['no',0,-1,65536,3001])assert.throws(()=>deploymentConfig({...config,PORT:String(value)}));
 assert.throws(()=>deploymentConfig({...config,DRIVER_PORT:'3001'}));
 assert.equal(deploymentConfig({}).port,10000);
});
