import {build} from 'esbuild';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
await mkdir('public/vendor',{recursive:true});
await build({entryPoints:['src/manuscript-paste.mjs'],bundle:true,format:'iife',platform:'browser',target:'es2022',minify:true,outfile:'public/vendor/manuscript-paste.js',legalComments:'eof'});
const licenses=await Promise.all(['parse5','entities'].map(async name=>{
 const root='node_modules/'+name;
 const {version}=JSON.parse(await readFile(root+'/package.json','utf8'));
 return name+' '+version+'\n'+await readFile(root+'/LICENSE','utf8');
}));
await writeFile('public/vendor/manuscript-paste.LICENSE.txt',licenses.join('\n'));
