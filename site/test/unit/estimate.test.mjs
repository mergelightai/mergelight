import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billed, compareCosts, defaultEstimate } from '../../src/bills.ts';

test('the starting amounts come from the individual billing lines', () => {
  assert.equal(billed.subscription, 120);
  assert.equal(billed.usageTotal, 323);
  assert.equal(billed.codeRabbit, 443);
  assert.equal(billed.copilot, 720.86);
  assert.equal(billed.total, 1163.86);
});

test('the full recorded bill is compared with one Light subscription', () => {
  assert.equal(defaultEstimate.developers, '1');
  assert.equal(defaultEstimate.plan, 'Light');
  assert.deepEqual(compareCosts(defaultEstimate), { before: 1163.86, after: 10, monthly: 1153.86, annual: 13846.32 });
});

test('plan changes, bill increases and break-even estimates keep their signs and cents', () => {
  const pro = { plan: 'Pro', developers: '10', current: '199,99' };
  assert.deepEqual(compareCosts(pro), { before: 199.99, after: 200, monthly: -0.01, annual: -0.12 });
  assert.equal(compareCosts({ ...pro, current: '200' }).annual, 0);
  assert.equal(compareCosts({ ...defaultEstimate, plan: 'Light (public repos)' }).after, 0);
  assert.equal(compareCosts({ ...defaultEstimate, plan: 'Free', current: '.49' }).annual, 5.88);
});

test('the calculator accepts a review bill pasted from its USD display', () => {
  assert.deepEqual(compareCosts({ ...defaultEstimate, current: '$1,163.86' }), compareCosts(defaultEstimate));
  assert.equal(compareCosts({ ...defaultEstimate, current: '1,700.50' }).annual, 20286);
});

test('invalid inputs never show a savings figure', () => {
  for (const developers of ['0', '1.5', '1001', '1e2', '']) assert.equal(compareCosts({ ...defaultEstimate, developers }), null);
  for (const current of ['-1', '1.222', '1,23,456', '1,700.001', 'Infinity', '1e3', '', '.']) {
    assert.equal(compareCosts({ ...defaultEstimate, current }), null);
  }
});
