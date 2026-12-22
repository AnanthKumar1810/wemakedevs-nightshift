import test from 'node:test';

test('08-skipped-case', (t) => {
  t.skip('missing payment emulator');
});
