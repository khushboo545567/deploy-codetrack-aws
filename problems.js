'use strict';

/**
 * Problem bank for CodeTrack.
 *
 * Each problem owns its statement, starter templates and test cases
 * (inputs + expected outputs). Sample tests are visible to the solver; hidden
 * tests are only revealed in the results panel when they fail. Expected outputs
 * for generated tests are produced by the reference implementations below, so
 * they can never drift out of sync.
 */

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

function makeGeneratedTest(name, input, expected) {
  return { name, sample: false, input, expected };
}

function formatArrayInput(nums) {
  return `${nums.length}\n${nums.join(' ')}\n`;
}

function formatNetworkInput(n, connections) {
  const lines = [`${n} ${connections.length}`];
  for (const [a, b] of connections) lines.push(`${a} ${b}`);
  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Problem 1: Count Dominant Elements
// ---------------------------------------------------------------------------

/** Reference solution for Count Dominant Elements (O(n)). */
function referenceCountDominantElements(input) {
  const data = input.trim().split(/\s+/).filter(Boolean).map(Number);
  const n = data[0];
  const nums = data.slice(1, 1 + n);

  if (n === 1) return '1\n';
  let count = 0;
  for (let i = 0; i < n; i += 1) {
    if (i === 0) {
      if (nums[0] >= nums[1]) count += 1;
    } else if (i === n - 1) {
      if (nums[n - 1] >= nums[n - 2]) count += 1;
    } else if (2 * nums[i] >= nums[i - 1] + nums[i + 1]) {
      count += 1;
    }
  }
  return `${count}\n`;
}

function buildCountDominantElementsTests() {
  const fixedNums = [
    { name: 'Sample 1', sample: true, nums: [1, 10, 2], expected: '1\n' },
    { name: 'Sample 2', sample: true, nums: [6, 4, 2], expected: '2\n' },
    { name: 'Sample 3', sample: true, nums: [7], expected: '1\n' },
    { name: 'Test 4 · All elements equal', nums: [5, 5, 5, 5, 5], expected: '5\n' },
    {
      name: 'Test 5 · Strictly increasing arithmetic progression',
      nums: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      expected: '9\n',
    },
    {
      name: 'Test 6 · Strictly decreasing arithmetic progression',
      nums: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
      expected: '9\n',
    },
    {
      name: 'Test 7 · Alternating highs and lows',
      nums: [100, 1, 100, 1, 100, 1, 100, 1, 100],
      expected: '5\n',
    },
    { name: 'Test 8 · Valley in the middle', nums: [100, 1, 1, 100], expected: '2\n' },
    { name: 'Test 9 · Peak surrounded by equal halves', nums: [1, 100, 100, 1], expected: '2\n' },
    { name: 'Test 10 · Two equal elements', nums: [50, 50], expected: '2\n' },
    { name: 'Test 11 · Two ascending elements', nums: [1, 100], expected: '1\n' },
    { name: 'Test 12 · Two descending elements', nums: [100, 1], expected: '1\n' },
    {
      name: 'Test 13 · Interior exactly equals the neighbor average',
      nums: [1, 2, 3],
      expected: '2\n',
    },
    {
      name: 'Test 14 · Interior just below the neighbor average',
      nums: [1, 2, 4],
      expected: '1\n',
    },
    { name: 'Test 15 · Single minimum element', nums: [1], expected: '1\n' },
    { name: 'Test 16 · Minimum values at maximum length', nums: Array(100).fill(1), expected: '100\n' },
    { name: 'Test 17 · Maximum values at maximum length', nums: Array(100).fill(100), expected: '100\n' },
  ];

  const alternating = [];
  for (let i = 0; i < 100; i += 1) alternating.push(i % 2 === 0 ? 100 : 1);

  const randA = mulberry32(0x4120c0de);
  const randomA = Array.from({ length: 100 }, () => randInt(randA, 1, 100));
  const randB = mulberry32(0x4120beef);
  const randomB = Array.from({ length: 73 }, () => randInt(randB, 1, 100));

  const fixed = fixedNums.map(({ name, sample, nums, expected }) => ({
    name,
    sample: Boolean(sample),
    input: formatArrayInput(nums),
    expected,
  }));

  const generated = [
    {
      name: 'Test 18 · Alternating extremes at maximum length',
      sample: false,
      input: formatArrayInput(alternating),
      expected: '50\n',
    },
    makeGeneratedTest(
      'Test 19 · 100 random values',
      formatArrayInput(randomA),
      referenceCountDominantElements(formatArrayInput(randomA))
    ),
    makeGeneratedTest(
      'Test 20 · 73 random values',
      formatArrayInput(randomB),
      referenceCountDominantElements(formatArrayInput(randomB))
    ),
  ];

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Problem 2: Assign Umbrella on Rainy Days
// ---------------------------------------------------------------------------

/** Reference solution for Assign Umbrella on Rainy Days (O(n)). */
function referenceAssignUmbrella(input) {
  const data = input.trim().split(/\s+/).filter(Boolean).map(Number);
  const n = data[0];
  const rain = data.slice(1, 1 + n);

  let aliceCount = 0;
  let bobCount = 0;
  const answer = [];
  for (let i = 0; i < n; i += 1) {
    const aliceNeeds = i < n - 1 && rain[i] === 1 && rain[i + 1] === 1;
    const bobNeeds = rain[i] === 1;

    if (aliceNeeds && bobNeeds) {
      if (aliceCount <= bobCount) {
        answer.push('Alice');
        aliceCount += 1;
      } else {
        answer.push('Bob');
        bobCount += 1;
      }
    } else if (aliceNeeds) {
      answer.push('Alice');
      aliceCount += 1;
    } else if (bobNeeds) {
      answer.push('Bob');
      bobCount += 1;
    } else {
      answer.push('None');
    }
  }
  return `${answer.join(' ')}\n`;
}

function buildAssignUmbrellaTests() {
  const fixedCases = [
    {
      name: 'Sample 1',
      sample: true,
      rain: [1, 1, 0, 1, 1],
      expected: 'Alice Bob None Alice Bob\n',
    },
    {
      name: 'Sample 2',
      sample: true,
      rain: [0, 1, 0, 1],
      expected: 'None Bob None Bob\n',
    },
    { name: 'Test 3 · Single dry day', rain: [0], expected: 'None\n' },
    { name: 'Test 4 · Single rainy day', rain: [1], expected: 'Bob\n' },
    {
      name: 'Test 5 · All dry days',
      rain: [0, 0, 0, 0, 0, 0],
      expected: 'None None None None None None\n',
    },
    {
      name: 'Test 6 · All rainy days, even length',
      rain: [1, 1, 1, 1, 1, 1],
      expected: 'Alice Bob Alice Bob Alice Bob\n',
    },
    {
      name: 'Test 7 · All rainy days, odd length',
      rain: [1, 1, 1, 1, 1],
      expected: 'Alice Bob Alice Bob Bob\n',
    },
    {
      name: 'Test 8 · Isolated rainy days',
      rain: [1, 0, 1, 0, 1],
      expected: 'Bob None Bob None Bob\n',
    },
    {
      name: 'Test 9 · Rain pair at the end',
      rain: [0, 0, 1, 1],
      expected: 'None None Alice Bob\n',
    },
    {
      name: 'Test 10 · Rain pair at the start',
      rain: [1, 1, 0, 0],
      expected: 'Alice Bob None None\n',
    },
    {
      name: 'Test 11 · Three-day rainy run',
      rain: [1, 1, 1, 0, 1],
      expected: 'Alice Bob Bob None Bob\n',
    },
    {
      name: 'Test 12 · Alternating days starting rainy',
      rain: [1, 0, 1, 0, 1, 0],
      expected: 'Bob None Bob None Bob None\n',
    },
    {
      name: 'Test 13 · Alternating days starting dry',
      rain: [0, 1, 0, 1, 0, 1],
      expected: 'None Bob None Bob None Bob\n',
    },
    {
      name: 'Test 14 · Two separate rainy pairs',
      rain: [1, 1, 0, 1, 1, 0],
      expected: 'Alice Bob None Alice Bob None\n',
    },
    {
      name: 'Test 15 · Four consecutive rainy days',
      rain: [1, 1, 1, 1],
      expected: 'Alice Bob Alice Bob\n',
    },
    {
      name: 'Test 16 · Long pattern with interruptions',
      rain: [0, 1, 1, 1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0],
      expected: 'None Alice Bob Bob None None Alice Bob None Alice Alice Bob Bob None\n',
    },
  ];

  const fixed = fixedCases.map(({ name, sample, rain, expected }) => ({
    name,
    sample: Boolean(sample),
    input: formatArrayInput(rain),
    expected,
  }));

  const randA = mulberry32(0x4116c0de);
  const randomA = Array.from({ length: 100 }, () => randInt(randA, 0, 1));
  const randB = mulberry32(0x4116beef);
  const randomB = Array.from({ length: 57 }, () => randInt(randB, 0, 1));

  const generated = [
    {
      name: 'Test 17 · All rainy days at maximum length',
      sample: false,
      input: formatArrayInput(Array(100).fill(1)),
      expected: `${Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 'Alice' : 'Bob')).join(' ')}\n`,
    },
    {
      name: 'Test 18 · All dry days at maximum length',
      sample: false,
      input: formatArrayInput(Array(100).fill(0)),
      expected: `${Array(100).fill('None').join(' ')}\n`,
    },
    makeGeneratedTest(
      'Test 19 · 100 random rain days',
      formatArrayInput(randomA),
      referenceAssignUmbrella(formatArrayInput(randomA))
    ),
    makeGeneratedTest(
      'Test 20 · 57 random rain days',
      formatArrayInput(randomB),
      referenceAssignUmbrella(formatArrayInput(randomB))
    ),
  ];

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Problem 3: Number of Operations to Make Network Connected
// ---------------------------------------------------------------------------

/** Reference solution for Network Connected using disjoint-set union. */
function referenceMakeNetworkConnected(input) {
  const data = input.trim().split(/\s+/).filter(Boolean).map(Number);
  const n = data[0];
  const m = data[1];
  const connections = [];
  for (let i = 0; i < m; i += 1) {
    connections.push([data[2 + 2 * i], data[3 + 2 * i]]);
  }

  if (m < n - 1) return '-1\n';

  const parent = Array.from({ length: n }, (_, i) => i);
  const rank = new Int32Array(n);
  let components = n;

  const find = (x) => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== root) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };

  const union = (a, b) => {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) return false;
    if (rank[ra] < rank[rb]) {
      const tmp = ra;
      ra = rb;
      rb = tmp;
    }
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra] += 1;
    return true;
  };

  for (const [a, b] of connections) {
    if (union(a, b)) components -= 1;
  }
  return `${components - 1}\n`;
}

function buildUniqueEdges(n, count, rand) {
  const edges = [];
  const seen = new Set();
  let attempts = 0;
  while (edges.length < count && attempts < count * 20 + 1000) {
    attempts += 1;
    const a = randInt(rand, 0, n - 1);
    const b = randInt(rand, 0, n - 1);
    if (a === b) continue;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo},${hi}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push([lo, hi]);
  }
  return edges;
}

function buildMakeNetworkConnectedTests() {
  const fixedCases = [
    {
      name: 'Sample 1',
      sample: true,
      n: 4,
      connections: [[0, 1], [0, 2], [1, 2]],
      expected: '1\n',
    },
    {
      name: 'Sample 2',
      sample: true,
      n: 6,
      connections: [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3]],
      expected: '2\n',
    },
    {
      name: 'Sample 3',
      sample: true,
      n: 6,
      connections: [[0, 1], [0, 2], [0, 3], [1, 2]],
      expected: '-1\n',
    },
    {
      name: 'Test 4 · Single computer with no cables',
      n: 1,
      connections: [],
      expected: '0\n',
    },
    {
      name: 'Test 5 · Two computers with one cable',
      n: 2,
      connections: [[0, 1]],
      expected: '0\n',
    },
    {
      name: 'Test 6 · Two computers with no cable',
      n: 2,
      connections: [],
      expected: '-1\n',
    },
    {
      name: 'Test 7 · Connected chain',
      n: 5,
      connections: [[0, 1], [1, 2], [2, 3], [3, 4]],
      expected: '0\n',
    },
    {
      name: 'Test 8 · Complete graph',
      n: 5,
      connections: [
        [0, 1], [0, 2], [0, 3], [0, 4],
        [1, 2], [1, 3], [1, 4],
        [2, 3], [2, 4],
        [3, 4],
      ],
      expected: '0\n',
    },
    {
      name: 'Test 9 · Two separate triangles',
      n: 6,
      connections: [[0, 1], [1, 2], [0, 2], [3, 4], [4, 5], [3, 5]],
      expected: '1\n',
    },
    {
      name: 'Test 10 · Disconnected with too few cables',
      n: 6,
      connections: [[0, 1], [1, 2], [3, 4], [4, 5]],
      expected: '-1\n',
    },
    {
      name: 'Test 11 · Cycle component plus separate pair',
      n: 7,
      connections: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [5, 6]],
      expected: '1\n',
    },
    {
      name: 'Test 12 · Dense component with isolated computers',
      n: 10,
      connections: [
        [0, 1], [0, 2], [0, 3], [0, 4],
        [1, 2], [1, 3], [1, 4],
        [2, 3], [2, 4],
        [3, 4],
      ],
      expected: '5\n',
    },
    {
      name: 'Test 13 · Three separate triangles',
      n: 9,
      connections: [
        [0, 1], [1, 2], [0, 2],
        [3, 4], [4, 5], [3, 5],
        [6, 7], [7, 8], [6, 8],
      ],
      expected: '2\n',
    },
    {
      name: 'Test 14 · Connected graph with extra cycle edges',
      n: 8,
      connections: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7],
        [0, 2], [2, 4], [4, 6],
      ],
      expected: '0\n',
    },
    {
      name: 'Test 15 · Dense cluster and six isolated computers',
      n: 11,
      connections: [
        [0, 1], [0, 2], [0, 3], [0, 4],
        [1, 2], [1, 3], [1, 4],
        [2, 3], [2, 4],
        [3, 4],
      ],
      expected: '6\n',
    },
  ];

  const fixed = fixedCases.map(({ name, sample, n, connections, expected }) => ({
    name,
    sample: Boolean(sample),
    input: formatNetworkInput(n, connections),
    expected,
  }));

  const randA = mulberry32(0x1319c0de);
  const randomA = buildUniqueEdges(25, 35, randA);
  const randB = mulberry32(0x1319beef);
  const randomB = buildUniqueEdges(40, 120, randB);

  const largeTree = [];
  for (let i = 0; i + 1 < 100000; i += 1) largeTree.push([i, i + 1]);
  const largeTreeWithExtra = [...largeTree, [0, 50000]];

  const denseCluster = [];
  for (let a = 0; a < 447; a += 1) {
    for (let b = a + 1; b < 447; b += 1) denseCluster.push([a, b]);
  }
  for (let b = 0; b < 319; b += 1) denseCluster.push([447, b]);

  const generated = [
    makeGeneratedTest(
      'Test 16 · Random small graph with 35 cables',
      formatNetworkInput(25, randomA),
      referenceMakeNetworkConnected(formatNetworkInput(25, randomA))
    ),
    makeGeneratedTest(
      'Test 17 · Random graph with 120 cables',
      formatNetworkInput(40, randomB),
      referenceMakeNetworkConnected(formatNetworkInput(40, randomB))
    ),
    {
      name: 'Test 18 · 100,000-computer chain',
      sample: false,
      input: formatNetworkInput(100000, largeTree),
      expected: '0\n',
    },
    {
      name: 'Test 19 · 100,000-computer chain with one extra cable',
      sample: false,
      input: formatNetworkInput(100000, largeTreeWithExtra),
      expected: '0\n',
    },
    {
      name: 'Test 20 · 100,000-computer dense component with 100,000 cables',
      sample: false,
      input: formatNetworkInput(100000, denseCluster),
      expected: '99552\n',
    },
  ];

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Statements & starters
// ---------------------------------------------------------------------------

const COUNT_DOMINANT_ELEMENTS_STARTERS = {
  python: `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    nums = list(map(int, data[1:1 + n]))
    # TODO: count the dominant elements and print the answer


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').trim().split(/\\s+/);
  const n = Number(data[0]);
  const nums = data.slice(1, 1 + n).map(Number);
  // TODO: count the dominant elements and print the answer
}

solve();
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n;
    if (!(cin >> n)) return 0;
    vector<int> nums(n);
    for (int &x : nums) cin >> x;
    // TODO: count the dominant elements and print the answer

    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        StringTokenizer st = new StringTokenizer(in.readLine());
        int n = Integer.parseInt(st.nextToken());
        int[] nums = new int[n];
        st = new StringTokenizer(in.readLine());
        for (int i = 0; i < n; i++) nums[i] = Integer.parseInt(st.nextToken());
        // TODO: count the dominant elements and print the answer
    }
}
`,
};

const ASSIGN_UMBRELLA_STARTERS = {
  python: `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    rain = list(map(int, data[1:1 + n]))
    # TODO: assign the umbrella each day and print the n answers


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').trim().split(/\\s+/);
  const n = Number(data[0]);
  const rain = data.slice(1, 1 + n).map(Number);
  // TODO: assign the umbrella each day and print the n answers
}

solve();
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n;
    if (!(cin >> n)) return 0;
    vector<int> rain(n);
    for (int &x : rain) cin >> x;
    // TODO: assign the umbrella each day and print the n answers

    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        StringTokenizer st = new StringTokenizer(in.readLine());
        int n = Integer.parseInt(st.nextToken());
        int[] rain = new int[n];
        st = new StringTokenizer(in.readLine());
        for (int i = 0; i < n; i++) rain[i] = Integer.parseInt(st.nextToken());
        // TODO: assign the umbrella each day and print the n answers
    }
}
`,
};

const MAKE_NETWORK_CONNECTED_STARTERS = {
  python: `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    m = int(data[1])
    connections = []
    for i in range(m):
        connections.append((int(data[2 + 2 * i]), int(data[3 + 2 * i])))
    # TODO: find the minimum number of cable moves, or -1 if impossible


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').trim().split(/\\s+/).map(Number);
  const n = data[0];
  const m = data[1];
  const connections = [];
  for (let i = 0; i < m; i += 1) {
    connections.push([data[2 + 2 * i], data[3 + 2 * i]]);
  }
  // TODO: find the minimum number of cable moves, or -1 if impossible
}

solve();
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    int n, m;
    if (!(cin >> n >> m)) return 0;
    vector<pair<int, int>> connections(m);
    for (auto &[a, b] : connections) cin >> a >> b;
    // TODO: find the minimum number of cable moves, or -1 if impossible

    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        StringTokenizer st = new StringTokenizer(in.readLine());
        int n = Integer.parseInt(st.nextToken());
        int m = Integer.parseInt(st.nextToken());
        int[][] connections = new int[m][2];
        for (int i = 0; i < m; i++) {
            st = new StringTokenizer(in.readLine());
            connections[i][0] = Integer.parseInt(st.nextToken());
            connections[i][1] = Integer.parseInt(st.nextToken());
        }
        // TODO: find the minimum number of cable moves, or -1 if impossible
    }
}
`,
};

const problems = [
  {
    id: 'count-dominant-elements',
    title: 'Count Dominant Elements',
    difficulty: 'Easy',
    statement: {
      intro: [
        'You are given an integer array <code>nums</code>.',
        'An element in <code>nums</code> is called <em>dominant</em> if it is greater than or equal to the average of its immediate neighbors. The immediate neighbors of <code>nums[i]</code> are <code>nums[i - 1]</code> and <code>nums[i + 1]</code> when those indices exist.',
        'A single element with no neighbors is considered dominant. Return the number of dominant elements in <code>nums</code>. To avoid floating-point rounding, an interior element is dominant exactly when <code>2 · nums[i] ≥ nums[i - 1] + nums[i + 1]</code>.',
      ],
      input: [
        'The first line contains a single integer <code>n</code> — the number of elements.',
        'The second line contains <code>n</code> space-separated integers <code>nums[0], nums[1], …, nums[n - 1]</code>.',
      ],
      output: [
        'Print a single integer — the number of dominant elements in <code>nums</code>.',
      ],
      examples: [
        {
          input: '3\n1 10 2',
          output: '1',
          note: '<code>10</code> is greater than the average of its neighbors <code>1</code> and <code>2</code>; the two endpoints are smaller than their only neighbor.',
        },
        {
          input: '3\n6 4 2',
          output: '2',
          note: '<code>6 ≥ 4</code> and <code>4 ≥ (6 + 2) / 2 = 4</code>, while <code>2 &lt; 4</code>.',
        },
        {
          input: '1\n7',
          output: '1',
          note: 'A single element has no neighbors, so it is dominant.',
        },
      ],
      constraints: [
        '<code>1 ≤ n ≤ 100</code>',
        '<code>1 ≤ nums[i] ≤ 100</code>',
        'An <code>O(n)</code> solution is expected to pass every test.',
      ],
    },
    starters: COUNT_DOMINANT_ELEMENTS_STARTERS,
    tests: buildCountDominantElementsTests(),
  },
  {
    id: 'assign-umbrella',
    title: 'Assign Umbrella on Rainy Days',
    difficulty: 'Easy',
    statement: {
      intro: [
        'You are given a binary array <code>rain</code> of length <code>n</code>, where <code>rain[i] == 1</code> means it rains on day <code>i</code>, and <code>rain[i] == 0</code> means it does not.',
        'Alice and Bob share a single umbrella over these <code>n</code> days. On each day <code>i</code>, Alice needs the umbrella if <code>rain[i] == rain[i + 1] == 1</code> for <code>0 ≤ i &lt; n - 1</code>. Bob needs the umbrella if <code>rain[i] == 1</code>.',
        'At most one of them can receive the umbrella. If only one person needs it, that person receives it. If both need it, it goes to whoever has received it fewer times so far; if they are tied, it goes to Alice. If neither needs it, no one receives it. A person\'s count increases only on a day they receive the umbrella, and both counts start at <code>0</code>.',
        'Print who receives the umbrella on each of the <code>n</code> days.',
      ],
      input: [
        'The first line contains a single integer <code>n</code> — the number of days.',
        'The second line contains <code>n</code> space-separated integers <code>rain[0], rain[1], …, rain[n - 1]</code>, each either <code>0</code> or <code>1</code>.',
      ],
      output: [
        'Print <code>n</code> space-separated strings, where the <code>i</code>-th string is <code>Alice</code>, <code>Bob</code>, or <code>None</code> denoting who receives the umbrella on day <code>i</code>.',
      ],
      examples: [
        {
          input: '5\n1 1 0 1 1',
          output: 'Alice Bob None Alice Bob',
          note: 'On days 0 and 3 both need it while counts are tied, so Alice receives it. Bob receives it on days 1 and 4; no one needs it on day 2.',
        },
        {
          input: '4\n0 1 0 1',
          output: 'None Bob None Bob',
          note: 'It never rains on two consecutive days, so Alice never needs the umbrella.',
        },
      ],
      constraints: [
        '<code>1 ≤ n ≤ 100</code>',
        '<code>rain[i]</code> is either <code>0</code> or <code>1</code>.',
        'An <code>O(n)</code> simulation is expected to pass every test.',
      ],
    },
    starters: ASSIGN_UMBRELLA_STARTERS,
    tests: buildAssignUmbrellaTests(),
  },
  {
    id: 'make-network-connected',
    title: 'Number of Operations to Make Network Connected',
    difficulty: 'Medium',
    statement: {
      intro: [
        'There are <code>n</code> computers numbered from <code>0</code> to <code>n - 1</code> connected by ethernet cables <code>connections</code> forming a network, where <code>connections[i] = [a<sub>i</sub>, b<sub>i</sub>]</code> represents a connection between computers <code>a<sub>i</sub></code> and <code>b<sub>i</sub></code>. Any computer can reach any other computer directly or indirectly through the network.',
        'You can extract certain cables between two directly connected computers and place them between any pair of disconnected computers to make them directly connected.',
        'Return the minimum number of times you need to do this in order to make all the computers connected. If it is not possible, return <code>-1</code>.',
      ],
      input: [
        'The first line contains two integers <code>n</code> and <code>m</code> — the number of computers and the number of cables.',
        'Each of the next <code>m</code> lines contains two integers <code>a<sub>i</sub></code> and <code>b<sub>i</sub></code> describing the <code>i</code>-th cable.',
      ],
      output: [
        'Print a single integer — the minimum number of cable moves required to connect all computers, or <code>-1</code> if it is impossible.',
      ],
      examples: [
        {
          input: '4 3\n0 1\n0 2\n1 2',
          output: '1',
          note: 'Remove the cable between computers 1 and 2 and place it between computers 0 and 3.',
        },
        {
          input: '6 5\n0 1\n0 2\n0 3\n1 2\n1 3',
          output: '2',
          note: 'Computers 4 and 5 are isolated; the two surplus cables inside the first component connect them.',
        },
        {
          input: '6 4\n0 1\n0 2\n0 3\n1 2',
          output: '-1',
          note: 'At least <code>n - 1 = 5</code> cables are needed to connect 6 computers.',
        },
      ],
      constraints: [
        '<code>1 ≤ n ≤ 10<sup>5</sup></code>',
        '<code>0 ≤ m ≤ min(n · (n - 1) / 2, 10<sup>5</sup>)</code>',
        '<code>0 ≤ a<sub>i</sub>, b<sub>i</sub> &lt; n</code> and <code>a<sub>i</sub> ≠ b<sub>i</sub></code>',
        'There are no repeated connections and no two computers are connected by more than one cable.',
        'An <code>O((n + m) α(n))</code> union-find solution is expected to pass every test.',
      ],
    },
    starters: MAKE_NETWORK_CONNECTED_STARTERS,
    tests: buildMakeNetworkConnectedTests(),
  },
];

function getProblem(id) {
  return problems.find((problem) => problem.id === id) || null;
}

function getPublicProblems() {
  return problems.map((problem) => ({
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
    statement: problem.statement,
    starters: problem.starters,
  }));
}

function getProblemMeta() {
  return problems.map((problem) => ({
    id: problem.id,
    title: problem.title,
    difficulty: problem.difficulty,
  }));
}

module.exports = {
  problems,
  getProblem,
  getPublicProblems,
  getProblemMeta,
  referenceCountDominantElements,
  referenceAssignUmbrella,
  referenceMakeNetworkConnected,
};
