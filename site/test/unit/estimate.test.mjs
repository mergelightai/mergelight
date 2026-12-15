import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareCosts } from '../../src/bills.ts';

const solo = { plan: 'Free', current: '30', extra: '0', developers: '1' };
const team = { ...solo, plan: 'Light', current: '1700', developers: '10' };

test('solo and team examples compare the full review bill with monthly seat fees', () => {
  assert.deepEqual(compareCosts(solo), { before: 30, after: 0, extra: 0, annual: 360 });
  assert.deepEqual(compareCosts(team), { before: 1700, after: 100, extra: 0, annual: 19200 });
  assert.deepEqual(compareCosts({ ...team, plan: 'Light (public repos)' }), { before: 1700, after: 0, extra: 0, annual: 20400 });
});

test('additional costs, cost increases and break-even estimates keep their signs and cents', () => {
  assert.deepEqual(compareCosts({ ...team, current: '300', plan: 'Pro', extra: '110,01' }), { before: 300, after: 310.01, extra: 110.01, annual: -120.12 });
  assert.deepEqual(compareCosts({ ...solo, current: '0' }), { before: 0, after: 0, extra: 0, annual: 0 });
  assert.equal(compareCosts({ ...solo, current: '0.50', extra: '.49' }).annual, 0.12);
});

test('the calculator accepts a review bill pasted from its USD display', () => {
  assert.deepEqual(compareCosts({ ...team, current: '$1,700' }), compareCosts(team));
  assert.equal(compareCosts({ ...team, current: '1,700.50', extra: '25,50' }).annual, 18900);
});

test('invalid inputs never show a savings figure', () => {
  for (const developers of ['0', '1.5', '1001', '1e2', '']) assert.equal(compareCosts({ ...team, developers }), null);
  for (const amount of ['-1', '1.222', '1,23,456', '1,700.001', 'Infinity', '1e3', '', '.']) {
    assert.equal(compareCosts({ ...team, current: amount }), null);
    assert.equal(compareCosts({ ...solo, extra: amount }), null);
  }
});
