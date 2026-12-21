'use strict';

/**
 * Problem bank for CodeTrack.
 *
 * Each problem owns its test cases (inputs + expected outputs). Sample tests are
 * visible to the solver; hidden tests are only revealed in the results panel when
 * they fail. Expected outputs for the large generated tests are produced by the
 * reference implementation below, so they can never drift out of sync.
 */

/** Reference solution for Merge Intervals (O(n log n)). */
function referenceMergeIntervals(input) {
  const nums = input.split(/\s+/).filter(Boolean).map(Number);
  const n = nums[0];
  const intervals = new Array(n);
  for (let i = 0; i < n; i += 1) {
    intervals[i] = [nums[1 + 2 * i], nums[2 + 2 * i]];
  }
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged = [];
  for (const [l, r] of intervals) {
    const last = merged[merged.length - 1];
    if (last && l <= last[1]) {
      if (r > last[1]) last[1] = r;
    } else {
      merged.push([l, r]);
    }
  }

  const lines = [String(merged.length)];
  for (const [l, r] of merged) lines.push(`${l} ${r}`);
  return `${lines.join('\n')}\n`;
}

function formatInput(intervals) {
  const lines = [String(intervals.length)];
  for (const [l, r] of intervals) lines.push(`${l} ${r}`);
  return `${lines.join('\n')}\n`;
}

/** Deterministic PRNG so generated tests are identical on every machine. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rand, min, max) {
  return min + Math.floor(rand() * (max - min + 1));
}

function makeGeneratedTest(name, intervals) {
  const input = formatInput(intervals);
  return { name, sample: false, input, expected: referenceMergeIntervals(input) };
}

function buildMergeIntervalsTests() {
  const fixed = [
    {
      name: 'Sample 1',
      sample: true,
      input: formatInput([
        [1, 3],
        [2, 6],
        [8, 10],
        [15, 18],
      ]),
      expected: '3\n1 6\n8 10\n15 18\n',
    },
    {
      name: 'Sample 2',
      sample: true,
      input: formatInput([
        [1, 4],
        [4, 5],
      ]),
      expected: '1\n1 5\n',
    },
    {
      name: 'Sample 3',
      sample: true,
      input: formatInput([[-4, 7]]),
      expected: '1\n-4 7\n',
    },
    {
      name: 'Test 4 · Nested, duplicate and touching intervals',
      sample: false,
      input: formatInput([
        [1, 10],
        [2, 3],
        [4, 5],
        [1, 10],
        [10, 12],
      ]),
      expected: '1\n1 12\n',
    },
    {
      name: 'Test 5 · Unsorted chain of touching intervals',
      sample: false,
      input: formatInput([
        [5, 6],
        [3, 4],
        [1, 2],
        [2, 3],
      ]),
      expected: '2\n1 4\n5 6\n',
    },
    {
      name: 'Test 6 · Negative endpoints',
      sample: false,
      input: formatInput([
        [-10, -1],
        [-5, 0],
        [2, 3],
        [-20, -15],
      ]),
      expected: '3\n-20 -15\n-10 0\n2 3\n',
    },
    {
      name: 'Test 7 · Single-point intervals in reverse order',
      sample: false,
      input: formatInput([
        [10, 10],
        [5, 5],
        [1, 1],
      ]),
      expected: '3\n1 1\n5 5\n10 10\n',
    },
    {
      name: 'Test 8 · Extreme endpoints',
      sample: false,
      input: formatInput([
        [-1000000000, 0],
        [0, 1000000000],
      ]),
      expected: '1\n-1000000000 1000000000\n',
    },
  ];

  // 120,000 mostly disjoint random intervals: stresses parsing, sorting and output volume.
  const randA = mulberry32(0xc0ffee);
  const random = [];
  for (let i = 0; i < 120000; i += 1) {
    const l = randInt(randA, -1000000000, 1000000000 - 1000);
    random.push([l, l + randInt(randA, 0, 1000)]);
  }

  // 200,000 heavily overlapping intervals: everything collapses into a few merged spans.
  const randB = mulberry32(0x5eed42);
  const dense = [];
  for (let i = 0; i < 200000; i += 1) {
    const l = randInt(randB, 0, 300000);
    dense.push([l, Math.min(1000000000, l + randInt(randB, 0, 5000))]);
  }

  return [
    ...fixed,
    makeGeneratedTest('Test 9 · 120,000 random intervals', random),
    makeGeneratedTest('Test 10 · 200,000 heavily overlapping intervals', dense),
  ];
}

const problems = [
  {
    id: 'merge-intervals',
    title: 'Merge Intervals',
    difficulty: 'Medium',
    tests: buildMergeIntervalsTests(),
  },
];

function getProblem(id) {
  return problems.find((problem) => problem.id === id) || null;
}

module.exports = { problems, getProblem, referenceMergeIntervals };
