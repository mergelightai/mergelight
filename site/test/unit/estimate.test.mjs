import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billed, compareCosts, defaults } from '../../src/bills.ts';

const { solo, team } = defaults;

test('the starting amounts come from the individual billing lines', () => {
  assert.equal(billed.seatTotal, 120);
  assert.equal(billed.usageTotal, 323);
  assert.equal(billed.codeRabbit, 443);
  assert.equal(billed.copilot, 720.86);
  assert.equal(billed.total, 1163.86);
});

test('team costs include the runner estimate and solo uses one invoiced seat', () => {
  assert.deepEqual(compareCosts(solo), { before: 60, after: 0, extra: 0, annual: 720 });
  assert.deepEqual(compareCosts(team), { before: 1163.86, after: 62, extra: 42, annual: 13222.32 });
  assert.deepEqual(compareCosts({ ...team, plan: 'Light (public repos)' }), { before: 1163.86, after: 42, extra: 42, annual: 13462.32 });
});

test('additional costs, cost increases and break-even estimates keep their signs and cents', () => {
  assert.deepEqual(compareCosts({ ...team, developers: '10', current: '300', plan: 'Pro', extra: '110,01' }), { before: 300, after: 310.01, extra: 110.01, annual: -120.12 });
  assert.deepEqual(compareCosts({ ...solo, current: '0' }), { before: 0, after: 0, extra: 0, annual: 0 });
  assert.equal(compareCosts({ ...solo, current: '0.50', extra: '.49' }).annual, 0.12);
});

test('the calculator accepts a review bill pasted from its USD display', () => {
  assert.deepEqual(compareCosts({ ...team, current: '$1,163.86' }), compareCosts(team));
  assert.equal(compareCosts({ ...team, developers: '10', current: '1,700.50', extra: '25,50' }).annual, 18900);
});

test('invalid inputs never show a savings figure', () => {
  for (const developers of ['0', '1.5', '1001', '1e2', '']) assert.equal(compareCosts({ ...team, developers }), null);
  for (const amount of ['-1', '1.222', '1,23,456', '1,700.001', 'Infinity', '1e3', '', '.']) {
    assert.equal(compareCosts({ ...team, current: amount }), null);
    assert.equal(compareCosts({ ...solo, extra: amount }), null);
  }
});
