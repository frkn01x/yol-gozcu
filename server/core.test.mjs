import {test} from 'node:test';
import assert from 'node:assert/strict';
import {digest,issueCode,matches,imageKind,transitions} from './core.mjs';

test('OTP uses six digits and binds digest to challenge and secret',()=>{
  const code=issueCode();
  assert.match(code,/^\d{6}$/);
  const first=digest('secret','id-1',code);
  assert.equal(first.length,64);
  assert(matches(first,digest('secret','id-1',code)));
  assert(!matches(first,digest('secret','id-2',code)));
  assert(!matches(first,digest('other','id-1',code)));
});
test('image signatures reject a claimed type without matching bytes',()=>{
  assert.equal(imageKind(Buffer.from('89504e470d0a1a0a','hex')),'image/png');
  assert.equal(imageKind(Buffer.from('ffd8ff','hex')),'image/jpeg');
  assert.equal(imageKind(Buffer.from('plain text')),null);
  assert.equal(imageKind(Buffer.alloc(0)),null);
});
test('status graph has terminal rejected and resolved states',()=>{
  assert.deepEqual(transitions.rejected,[]);
  assert.deepEqual(transitions.resolved,[]);
  assert.deepEqual(transitions.approved,['resolved']);
});
