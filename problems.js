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

// ---------------------------------------------------------------------------
// Problem 1: Merge Intervals
// ---------------------------------------------------------------------------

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

function makeGeneratedTest(name, input, expected) {
  return { name, sample: false, input, expected };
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

  const generated = [random, dense].map((intervals, i) => {
    const input = formatInput(intervals);
    const name = i === 0 ? 'Test 9 · 120,000 random intervals' : 'Test 10 · 200,000 heavily overlapping intervals';
    return { name, sample: false, input, expected: referenceMergeIntervals(input) };
  });

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Problem 2: Balanced Brackets
// ---------------------------------------------------------------------------

/** Reference solution for Balanced Brackets. */
function referenceBalancedBrackets(input) {
  const s = input.trim();
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const stack = [];
  for (const ch of s) {
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push(ch);
    } else if (pairs[ch]) {
      if (stack.pop() !== pairs[ch]) return 'NO\n';
    } else {
      return 'NO\n';
    }
  }
  return stack.length === 0 ? 'YES\n' : 'NO\n';
}

function buildBalancedBracketsTests() {
  const fixed = [
    { name: 'Sample 1', sample: true, input: '()[]{}\n', expected: 'YES\n' },
    { name: 'Sample 2', sample: true, input: '(]\n', expected: 'NO\n' },
    { name: 'Sample 3', sample: true, input: '{[()()]}\n', expected: 'YES\n' },
    {
      name: 'Test 4 · Interleaved pairs',
      sample: false,
      input: '([)]\n',
      expected: referenceBalancedBrackets('([)]\n'),
    },
    {
      name: 'Test 5 · Unclosed openers',
      sample: false,
      input: '(((\n',
      expected: referenceBalancedBrackets('(((\n'),
    },
    {
      name: 'Test 6 · Closing bracket first',
      sample: false,
      input: ')()\n',
      expected: referenceBalancedBrackets(')()\n'),
    },
    {
      name: 'Test 7 · Every bracket type, in sequence',
      sample: false,
      input: '[][]{}()\n',
      expected: referenceBalancedBrackets('[][]{}()\n'),
    },
  ];

  const deepNested = `${'('.repeat(20000)}${')'.repeat(20000)}\n`;
  const oddDeep = `${'['.repeat(15000)}${']'.repeat(14999)}\n`;

  const rand = mulberry32(0xbadc0de);
  const symbols = '()[]{}';
  let randomString = '';
  for (let i = 0; i < 50000; i += 1) {
    randomString += symbols[Math.floor(rand() * symbols.length)];
  }

  const generated = [
    makeGeneratedTest('Test 8 · 20,000 nested pairs', deepNested, referenceBalancedBrackets(deepNested)),
    makeGeneratedTest('Test 9 · 50,000 random brackets', `${randomString}\n`, referenceBalancedBrackets(`${randomString}\n`)),
    makeGeneratedTest('Test 10 · 15,000 deep, one missing close', oddDeep, referenceBalancedBrackets(oddDeep)),
  ];

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Problem 3: Grid Escape (shortest path on a grid)
// ---------------------------------------------------------------------------

/** Reference solution for shortest path in a grid (BFS). */
function referenceGridEscape(input) {
  const lines = input.trim().split(/\r?\n/);
  const [n, m] = lines[0].trim().split(/\s+/).map(Number);
  const grid = lines.slice(1, 1 + n).map((line) => line.trim());
  let start = -1;
  let exit = -1;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < m; c += 1) {
      const ch = grid[r][c];
      if (ch === 'S') start = r * m + c;
      else if (ch === 'E') exit = r * m + c;
    }
  }
  if (start === -1 || exit === -1) return '-1\n';

  const dist = new Int32Array(n * m).fill(-1);
  const queue = new Int32Array(n * m);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;

  while (head < tail) {
    const cur = queue[head++];
    if (cur === exit) return `${dist[cur]}\n`;
    const r = Math.floor(cur / m);
    const c = cur % m;
    const d = dist[cur];
    if (r > 0) {
      const next = cur - m;
      if (dist[next] === -1 && grid[r - 1][c] !== '#') {
        dist[next] = d + 1;
        queue[tail++] = next;
      }
    }
    if (r + 1 < n) {
      const next = cur + m;
      if (dist[next] === -1 && grid[r + 1][c] !== '#') {
        dist[next] = d + 1;
        queue[tail++] = next;
      }
    }
    if (c > 0) {
      const next = cur - 1;
      if (dist[next] === -1 && grid[r][c - 1] !== '#') {
        dist[next] = d + 1;
        queue[tail++] = next;
      }
    }
    if (c + 1 < m) {
      const next = cur + 1;
      if (dist[next] === -1 && grid[r][c + 1] !== '#') {
        dist[next] = d + 1;
        queue[tail++] = next;
      }
    }
  }
  return '-1\n';
}

function formatGridInput(grid) {
  const rows = grid.length;
  const cols = grid[0].length;
  return `${rows} ${cols}\n${grid.join('\n')}\n`;
}

function buildGridEscapeTests() {
  const fixed = [
    {
      name: 'Sample 1',
      sample: true,
      input: formatGridInput(['S..#', '.#..', '...E']),
      expected: referenceGridEscape(formatGridInput(['S..#', '.#..', '...E'])),
    },
    {
      name: 'Sample 2',
      sample: true,
      input: formatGridInput(['S#', '#E']),
      expected: '-1\n',
    },
    {
      name: 'Sample 3',
      sample: true,
      input: formatGridInput(['SE']),
      expected: '1\n',
    },
    {
      name: 'Test 4 · Corridor that turns back on itself',
      sample: false,
      input: formatGridInput(['S.#..', '.#.#.', '.#...', '...#.', '...E.']),
      expected: referenceGridEscape(formatGridInput(['S.#..', '.#.#.', '.#...', '...#.', '...E.'])),
    },
    {
      name: 'Test 5 · Open 3 x 3 grid',
      sample: false,
      input: formatGridInput(['S..', '...', '..E']),
      expected: referenceGridEscape(formatGridInput(['S..', '...', '..E'])),
    },
    {
      name: 'Test 6 · Start boxed in',
      sample: false,
      input: formatGridInput(['#S#', '.#.', '#.E']),
      expected: '-1\n',
    },
    {
      name: 'Test 7 · Exit surrounded by walls',
      sample: false,
      input: formatGridInput(['S...#', '###.#', '#...#', '#.###', '#..E#']),
      expected: referenceGridEscape(formatGridInput(['S...#', '###.#', '#...#', '#.###', '#..E#'])),
    },
  ];

  // 300 x 300 open board: stresses BFS over 90,000 cells.
  const openRows = [];
  for (let r = 0; r < 300; r += 1) {
    let row = '.'.repeat(300);
    if (r === 0) row = `S${row.slice(1)}`;
    if (r === 299) row = `${row.slice(0, 299)}E`;
    openRows.push(row);
  }
  const openInput = formatGridInput(openRows);

  // 199 x 199 serpentine maze: only one long winding path, 19,800 moves.
  const snakeRows = [];
  const snakeSize = 199;
  for (let r = 0; r < snakeSize; r += 1) {
    if (r % 2 === 1) {
      const gapCol = ((r - 1) / 2) % 2 === 0 ? snakeSize - 1 : 0;
      snakeRows.push(`${'#'.repeat(gapCol)}.${'#'.repeat(snakeSize - gapCol - 1)}`);
    } else {
      snakeRows.push('.'.repeat(snakeSize));
    }
  }
  snakeRows[0] = `S${snakeRows[0].slice(1)}`;
  snakeRows[snakeSize - 1] = `${snakeRows[snakeSize - 1].slice(0, snakeSize - 1)}E`;
  const mazeInput = formatGridInput(snakeRows);

  // Vertical wall at column 149 with a single gap near the bottom: forces an 859-move detour.
  const wallRows = [];
  const wallSize = 300;
  for (let r = 0; r < wallSize; r += 1) {
    if (r === 280) {
      wallRows.push('.'.repeat(wallSize));
    } else {
      wallRows.push(`${'.'.repeat(149)}#${'.'.repeat(wallSize - 150)}`);
    }
  }
  wallRows[0] = `S${wallRows[0].slice(1, wallSize - 1)}E`;
  const wallInput = formatGridInput(wallRows);

  const generated = [
    makeGeneratedTest('Test 8 · 300 x 300 open grid', openInput, referenceGridEscape(openInput)),
    makeGeneratedTest('Test 9 · 199 x 199 serpentine maze', mazeInput, referenceGridEscape(mazeInput)),
    makeGeneratedTest('Test 10 · 300 x 300 single-gap wall', wallInput, referenceGridEscape(wallInput)),
  ];

  return [...fixed, ...generated];
}

// ---------------------------------------------------------------------------
// Statements & starters
// ---------------------------------------------------------------------------

const MERGE_INTERVALS_STARTERS = {
  python: `import sys


def solve():
    data = sys.stdin.buffer.read().split()
    n = int(data[0])
    # TODO: parse the intervals, merge them and print the answer


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const data = fs.readFileSync(0, 'utf8').split(/\\s+/).filter(Boolean);
  const n = Number(data[0]);
  // TODO: parse the intervals, merge them and print the answer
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
    // TODO: read the n intervals, merge them and print the answer

    return 0;
}
`,
  java: `import java.io.*;
import java.util.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        int n = Integer.parseInt(in.readLine().trim());
        // TODO: read the n intervals, merge them and print the answer
    }
}
`,
};

const BALANCED_BRACKETS_STARTERS = {
  python: `import sys


def solve():
    s = sys.stdin.readline().strip()
    # TODO: check whether the brackets are balanced and print YES or NO


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const s = fs.readFileSync(0, 'utf8').trim();
  // TODO: check whether the brackets are balanced and print YES or NO
}

solve();
`,
  cpp: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    string s;
    if (!(cin >> s)) return 0;
    // TODO: check whether the brackets are balanced and print YES or NO

    return 0;
}
`,
  java: `import java.io.*;

public class Main {
    public static void main(String[] args) throws IOException {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        String s = in.readLine().trim();
        // TODO: check whether the brackets are balanced and print YES or NO
    }
}
`,
};

const GRID_ESCAPE_STARTERS = {
  python: `import sys


def solve():
    input = sys.stdin.buffer.readline
    n, m = map(int, input().split())
    grid = [input().strip().decode() for _ in range(n)]
    # TODO: BFS from S to E and print the minimum number of moves, or -1


if __name__ == "__main__":
    solve()
`,
  javascript: `'use strict';
const fs = require('fs');

function solve() {
  const lines = fs.readFileSync(0, 'utf8').trim().split(/\\r?\\n/);
  const [n, m] = lines[0].trim().split(/\\s+/).map(Number);
  const grid = lines.slice(1, 1 + n).map((line) => line.trim());
  // TODO: BFS from S to E and print the minimum number of moves, or -1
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
    vector<string> grid(n);
    for (string &row : grid) cin >> row;
    // TODO: BFS from S to E and print the minimum number of moves, or -1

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
        String[] grid = new String[n];
        for (int i = 0; i < n; i++) grid[i] = in.readLine().trim();
        // TODO: BFS from S to E and print the minimum number of moves, or -1
    }
}
`,
};

const problems = [
  {
    id: 'merge-intervals',
    title: 'Merge Intervals',
    difficulty: 'Medium',
    statement: {
      intro: [
        'Given <code>n</code> closed intervals <code>[l<sub>i</sub>, r<sub>i</sub>]</code> on the number line, merge every pair of overlapping or touching intervals and print the resulting list of disjoint intervals in increasing order of their starting point.',
        'Two intervals overlap or touch when the start of the later one is less than or equal to the end of the earlier one. For example, <code>[1, 3]</code> and <code>[3, 5]</code> merge into <code>[1, 5]</code>, while <code>[1, 3]</code> and <code>[4, 5]</code> stay separate.',
      ],
      input: [
        'The first line contains a single integer <code>n</code> — the number of intervals.',
        'Each of the next <code>n</code> lines contains two integers <code>l<sub>i</sub></code> and <code>r<sub>i</sub></code>, the endpoints of the <code>i</code>-th interval.',
      ],
      output: [
        'On the first line, print a single integer <code>m</code> — the number of intervals after merging.',
        'Each of the next <code>m</code> lines must contain two integers <code>L<sub>j</sub></code> and <code>R<sub>j</sub></code> separated by a single space: the <code>j</code>-th merged interval.',
        'The merged intervals must be printed in strictly increasing order of their start point.',
      ],
      examples: [
        {
          input: '4\n1 3\n2 6\n8 10\n15 18',
          output: '3\n1 6\n8 10\n15 18',
          note: '<code>[1, 3]</code> and <code>[2, 6]</code> merge into <code>[1, 6]</code>; the other two intervals do not overlap with anything.',
        },
        {
          input: '2\n1 4\n4 5',
          output: '1\n1 5',
          note: 'Touching intervals are merged.',
        },
        {
          input: '1\n-4 7',
          output: '1\n-4 7',
          note: 'A single interval is already merged. Endpoints can be negative.',
        },
      ],
      constraints: [
        '<code>1 ≤ n ≤ 2 × 10<sup>5</sup></code>',
        '<code>−10<sup>9</sup> ≤ l<sub>i</sub> ≤ r<sub>i</sub> ≤ 10<sup>9</sup></code>',
        'The intervals are given in arbitrary order and may touch, be nested, or coincide.',
        'An <code>O(n log n)</code> solution is expected to pass every test.',
      ],
    },
    starters: MERGE_INTERVALS_STARTERS,
    tests: buildMergeIntervalsTests(),
  },
  {
    id: 'balanced-brackets',
    title: 'Balanced Brackets',
    difficulty: 'Easy',
    statement: {
      intro: [
        'A bracket string consists only of the characters <code>(</code>, <code>)</code>, <code>[</code>, <code>]</code>, <code>{</code> and <code>}</code>. It is <em>balanced</em> when every closing bracket matches the most recent unmatched opening bracket of the same type, and no opening bracket is left unclosed.',
        'For example, <code>{[()()]}</code> is balanced, while <code>([)]</code> and <code>(((</code> are not.',
      ],
      input: [
        'A single line containing the bracket string <code>s</code>.',
      ],
      output: [
        'Print <code>YES</code> if <code>s</code> is balanced, otherwise print <code>NO</code>.',
      ],
      examples: [
        { input: '()[]{}', output: 'YES', note: 'Each pair is immediately closed.' },
        { input: '(]', output: 'NO', note: 'The closing bracket does not match the opener.' },
        { input: '{[()()]}', output: 'YES', note: 'Nested and sequential pairs are handled.' },
      ],
      constraints: [
        '<code>1 ≤ |s| ≤ 10<sup>5</sup></code>',
        '<code>s</code> contains only bracket characters.',
        'An <code>O(|s|)</code> stack-based solution is expected.',
      ],
    },
    starters: BALANCED_BRACKETS_STARTERS,
    tests: buildBalancedBracketsTests(),
  },
  {
    id: 'grid-escape',
    title: 'Grid Escape',
    difficulty: 'Hard',
    statement: {
      intro: [
        'You are given an <code>n × m</code> grid made of open cells <code>.</code>, walls <code>#</code>, a start cell <code>S</code> and an exit cell <code>E</code>. In one move you may step from a cell to any of its four neighbours (up, down, left, right) as long as that neighbour is not a wall and is inside the grid.',
        'Find the minimum number of moves needed to walk from <code>S</code> to <code>E</code>. If <code>E</code> cannot be reached, report <code>-1</code>.',
      ],
      input: [
        'The first line contains two integers <code>n</code> and <code>m</code> — the grid dimensions.',
        'Each of the next <code>n</code> lines contains a string of length <code>m</code> made of <code>.</code>, <code>#</code>, <code>S</code> and <code>E</code>.',
      ],
      output: [
        'Print a single integer — the minimum number of moves from <code>S</code> to <code>E</code>, or <code>-1</code> if there is no path.',
      ],
      examples: [
        {
          input: '3 4\nS..#\n.#..\n...E',
          output: '5',
          note: 'The wall at the top right forces a detour; the shortest path takes 5 moves.',
        },
        {
          input: '2 2\nS#\n#E',
          output: '-1',
          note: 'All neighbours of both <code>S</code> and <code>E</code> are walls.',
        },
        {
          input: '1 2\nSE',
          output: '1',
          note: 'The exit is directly to the right of the start.',
        },
      ],
      constraints: [
        '<code>1 ≤ n, m ≤ 500</code>',
        'The grid contains exactly one <code>S</code> and one <code>E</code>, and <code>S ≠ E</code>.',
        'An <code>O(n · m)</code> BFS solution is expected to pass every test.',
      ],
    },
    starters: GRID_ESCAPE_STARTERS,
    tests: buildGridEscapeTests(),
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
  referenceMergeIntervals,
  referenceBalancedBrackets,
  referenceGridEscape,
};
