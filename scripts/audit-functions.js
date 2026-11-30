// Read-only inventory of authored app code, including unimported functions.
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {inventoryFunctions,summarizeFunctions} from './lib/function-inventory.js';
const root=new URL('../',import.meta.url);
async function scan(directory){
 const entries=await readdir(new URL(directory,root),{withFileTypes:true});
 const functions=[];
 for(const entry of entries){
  if(['node_modules','vendor','.git','build','dist'].includes(entry.name))continue;
  const path=directory+entry.name;
  if(entry.isDirectory())functions.push(...await scan(path+'/'));
  else if(/\.(?:js|mjs|cjs)$/.test(path))functions.push(...inventoryFunctions(await readFile(new URL(path,root),'utf8'),path));
 }
 return functions;
}
const functions=[];
for(const directory of ['shared/','broker-app/','driver-app/','store-app/','simulator-app/','mobile/','scripts/'])functions.push(...await scan(directory));
process.stdout.write(JSON.stringify({root:fileURLToPath(root),...summarizeFunctions(functions),note:'Inventory includes nested callbacks. Direct calls are for review; this report does not certify purity or coverage.',functions},null,2)+'\n');
