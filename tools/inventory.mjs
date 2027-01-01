import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadManifest, WORKSPACE_ROOT } from '../adapters/shared/config.mjs';

const require = createRequire(resolve(WORKSPACE_ROOT,'adapters/thimorrow-bloodwright/package.json'));
const ts = require('typescript');
const manifest = loadManifest();
const cwd = process.argv[2];
if (!cwd) throw new Error('Provide a Playwright checkout at the pinned revision');
const git = (...args) => execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:32*1024*1024});
const commit = git('rev-parse','HEAD').trim();
if (commit !== manifest.upstreamPlaywright.commit) throw new Error('Unexpected Playwright commit');
const files = git('ls-files','-z','tests/page','tests/playwright-test').split('\0').filter(f=>f.endsWith('.spec.ts'));
if (!files.length || git('status','--porcelain','--untracked-files=no','--','tests/page','tests/playwright-test'))
  throw new Error('Expected clean, pinned spec directories');
const entries = [];
for (const file of files.sort()) {
  const source = ts.createSourceFile(file,readFileSync(resolve(cwd,file),'utf8'),ts.ScriptTarget.Latest,true);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        ['it','test'].includes(node.expression.text) && node.arguments.length>=2) {
      const title = node.arguments[0], fn = node.arguments.at(-1);
      if (ts.isStringLiteralLike(title) && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const first = fn.parameters[0]?.name;
        const fixtures = first && ts.isObjectBindingPattern(first)
          ? first.elements.map(e => (e.propertyName || e.name).getText(source)) : null;
        const selected = manifest.cases.filter(c=>c.specFile==='upstream/playwright/'+file && c.title===title.text);
        entries.push({file,line:source.getLineAndCharacterOfPosition(node.getStart(source)).line+1,
          title:title.text,fixtures,manifestIds:selected.map(c=>c.id)});
      }
    }
    ts.forEachChild(node,visit);
  }
  visit(source);
}
const missing = manifest.cases.filter(c=>c.suite!=='control' && !entries.some(e=>e.manifestIds.includes(c.id)));
const summary = {commit,files:files.length,literalCalls:entries.length,unresolvedIds:missing.map(c=>c.id)};
mkdirSync('results',{recursive:true});
writeFileSync('results/inventory.json',JSON.stringify({...summary,entries},null,2));
console.log(summary);
if (!entries.length) process.exitCode = 1;
