import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventoryFunctions,summarizeFunctions} from '../scripts/lib/function-inventory.js';
test('inventoryFunctions finds declarations, arrows, methods, assignments and callbacks in stable source order',()=>{
 const source='export function first(){fetch("/"); [1].map(x=>x+1)}\nconst second=async()=>Date.now();\nconst obj={method(){return 1}};\nwindow.handler=function(){return 2};';
 const functions=inventoryFunctions(source,'app.js');
 assert.deepEqual(functions.map(f=>f.name),['first','<callback>','second','method','handler']);
 assert.deepEqual(functions[0].directCalls,['[1].map','fetch']);
 assert.deepEqual(functions[1].directCalls,[]);assert.deepEqual(functions[2].directCalls,['Date.now']);
 assert.equal(functions[2].async,true);assert.equal(functions[2].line,2);
 for(const f of functions)assert.ok(source.slice(f.start,f.end).length>0);
 assert.deepEqual(functions,inventoryFunctions(source,'app.js'));
});
test('inventoryFunctions handles CommonJS, constructors and duplicate anonymous functions without executing code',()=>{
 const source='#!/usr/bin/env node\nmodule.exports=function(){throw new Error("never execute")};\nclass Example{constructor(){} value(){return ()=>1}}';
 const functions=inventoryFunctions(source,'app.cjs');assert.equal(functions.length,4);
 assert.deepEqual(functions[0].directCalls,['Error']);
 assert.equal(new Set(functions.map(f=>f.start)).size,4);
 assert.deepEqual(inventoryFunctions('// no functions','empty.js'),[]);
 assert.throws(()=>inventoryFunctions('function {','bad.js'),SyntaxError);
});
test('summarizeFunctions counts all functions per source file and handles empty projects',()=>{
 assert.deepEqual(summarizeFunctions([]),{fileCount:0,functionCount:0,files:{}});
 assert.deepEqual(summarizeFunctions([{file:'a.js'},{file:'a.js'},{file:'b.js'}]),{fileCount:2,functionCount:3,files:{'a.js':2,'b.js':1}});
});
