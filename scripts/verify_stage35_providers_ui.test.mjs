import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('live settings omit the retired readiness panel and PASS credential form',async()=>{
 for(const file of ['public/js/core/role-modules.js','public/js/admin/admin-console.js']){
  const source=await readFile(new URL('../'+file,import.meta.url),'utf8');
  assert.doesNotMatch(source,/AdminProviderSettings|admin-provider-settings|운영 전환 준비 상태|\/api\/v2\/admin\/providers/);
 }
});
