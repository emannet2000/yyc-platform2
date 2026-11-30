import {parse} from 'acorn';
const isFunction=node=>['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node?.type);
const children=node=>Object.entries(node).flatMap(([key,value])=>key==='loc'?[]:Array.isArray(value)?value.filter(x=>x?.type):value?.type?[value]:[]);
function label(node,parent){
 if(node.id?.name)return node.id.name;
 if(parent?.type==='VariableDeclarator')return parent.id.name||'<destructured>';
 if(parent?.type==='Property'||parent?.type==='MethodDefinition')return parent.key.name||String(parent.key.value);
 if(parent?.type==='AssignmentExpression')return parent.left.property?.name||parent.left.name||'<assignment>';
 return '<callback>';
}
/** Source inventory only: direct calls do not prove purity or test coverage. */
export function inventoryFunctions(source,file){
 const ast=parse(source,{ecmaVersion:'latest',sourceType:file.endsWith('.cjs')?'script':'module',locations:true,allowHashBang:true});
 const functions=[];
 function visit(node,parent){
  if(isFunction(node)){
   const calls=new Set();
   function collect(current){
    if(current!==node&&isFunction(current))return;
    if(current.type==='CallExpression'||current.type==='NewExpression')calls.add(source.slice(current.callee.start,current.callee.end));
    for(const child of children(current))collect(child);
   }
   collect(node);
   functions.push({file,name:label(node,parent),line:node.loc.start.line,column:node.loc.start.column,start:node.start,end:node.end,async:node.async,directCalls:[...calls].sort()});
  }
  for(const child of children(node))visit(child,node);
 }
 visit(ast,null);return functions;
}
export function summarizeFunctions(functions){
 const files={};for(const f of functions)files[f.file]=(files[f.file]||0)+1;
 return {fileCount:Object.keys(files).length,functionCount:functions.length,files};
}
