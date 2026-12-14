import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCosts } from '../../src/bills.ts';

const solo = { plan: 'Free', current: '30', extra: '0', developers: '1' };
const team = { ...solo, plan: 'Light', current: '300', developers: '10' };

test('solo and team examples compare the full review bill with monthly seat fees', () => {
  assert.deepEqual(compareCosts(solo), { before: 30, after: 0, extra: 0, annual: 360 });
  assert.deepEqual(compareCosts(team), { before: 300, after: 100, extra: 0, annual: 2400 });
  assert.deepEqual(compareCosts({ ...team, plan: 'Light (public repos)' }), { before: 300, after: 0, extra: 0, annual: 3600 });
});

test('additional costs, cost increases and break-even estimates keep their signs and cents', () => {
  assert.deepEqual(compareCosts({ ...team, plan: 'Pro', extra: '110,01' }), { before: 300, after: 310.01, extra: 110.01, annual: -120.12 });
  assert.deepEqual(compareCosts({ ...solo, current: '0' }), { before: 0, after: 0, extra: 0, annual: 0 });
  assert.equal(compareCosts({ ...solo, current: '0.50', extra: '.49' }).annual, 0.12);
});

test('invalid inputs never show a savings figure', () => {
  for (const developers of ['0', '1.5', '1001', '1e2', '']) assert.equal(compareCosts({ ...team, developers }), null);
  for (const amount of ['-1', '1.222', 'Infinity', '1e3', '', '.']) {
    assert.equal(compareCosts({ ...team, current: amount }), null);
    assert.equal(compareCosts({ ...solo, extra: amount }), null);
  }
});
