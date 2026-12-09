import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root=fileURLToPath(new URL('../web/',import.meta.url));
async function walk(directory){
  const entries=await readdir(directory,{withFileTypes:true});
  return (await Promise.all(entries.map(entry=>entry.isDirectory()?walk(path.join(directory,entry.name)):
    entry.name.endsWith('.js')?[path.join(directory,entry.name)]:[]))).flat().sort();
}
const files=await walk(root);
if(!files.length)throw Error('No shipped JavaScript found');
for(const filename of files){
  const check=spawnSync(process.execPath,['--check',filename],{stdio:'inherit'});
  if(check.status!==0)process.exit(check.status||1);
}
console.log(`Syntax passed: ${files.length} shipped JavaScript files`);
