const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const SITE = (args.site || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const TOKEN = args.token || '';
const ROOM = args.room || 'vc-beta';
const N = Math.min(parseInt(args.n, 10) || 16, 32);
const CHURN = Math.min(parseInt(args.churn, 10) || 6, N);
if (!TOKEN) {
  console.error('Missing --token <JWT>. Grab one from browser devtools (jwt_token cookie).');
  process.exit(2);
}

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
}

async function api(path, opts = {}) {
  const res = await fetch(SITE + path, {
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

function verifyTree(t, ids, label) {
  check(label + ': root is first joiner', t.root === ids[0]);
  let okParents = true;
  for (const id of ids) {
    if (id === t.root) {
      if (t.parent[id] !== null && t.parent[id] !== undefined) okParents = false;
    } else if (!t.parent[id]) okParents = false;
  }
  check(label + ': exactly one parent each', okParents);
  const fan = Object.values(t.children).every((k) => k.length <= t.maxChildren);
  check(label + ': fanout <= ' + t.maxChildren, fan);
  let acyclic = true;
  for (const id of ids) {
    let cur = id;
    let hops = 0;
    while (t.parent[cur] && hops <= 60) { cur = t.parent[cur]; hops++; }
    if (cur !== t.root || hops > 60) { acyclic = false; break; }
  }
  check(label + ': acyclic, all reach root', acyclic);
  check(label + ': depth <= ' + t.maxHops, t.maxDepth <= t.maxHops, 'depth=' + t.maxDepth);
}

(async () => {
  const t0 = Date.now();

  const ids = [];
  for (let i = 0; i < N; i++) {
    const r = await api(`/api/beta/voice/${ROOM}/join`, {
      method: 'POST', body: JSON.stringify({ username: 'stress' + i }),
    });
    if (r.status !== 200) {
      check('join peer ' + i, false, 'status=' + r.status + ' ' + JSON.stringify(r.body));
      break;
    }
    ids.push(r.body.peerId);
  }
  check('join N=' + N, ids.length === N, ids.length + ' joined in ' + (Date.now() - t0) + 'ms');


  let tr = await api(`/api/beta/voice/${ROOM}/tree`);
  verifyTree(tr.body.tree, ids, 'rest');


  for (const id of ids) {
    await api(`/api/beta/voice/${ROOM}/metrics`, {
      method: 'POST',
      body: JSON.stringify({ peerId: id, stats: { rttMs: 40 + Math.random() * 80, loss: 0, jitterMs: 5, children: 0, fwdStreams: 1, rejoins: 0 } }),
    });
  }
  tr = await api(`/api/beta/voice/${ROOM}/tree`);
  const scored = Object.values(tr.body.health || {}).filter((h) => h.scored).length;
  check('metrics scored for all', scored === ids.length, scored + '/' + ids.length);


  const tree = tr.body.tree;
  const victim = ids.find((id) => id !== tree.root && (tree.children[id] || []).length > 0);
  if (victim) {
    const kidsBefore = tree.children[victim].length;
    await api(`/api/beta/voice/${ROOM}/leave`, {
      method: 'POST', body: JSON.stringify({ peerId: victim }),
    });
    const alive = ids.filter((id) => id !== victim);
    tr = await api(`/api/beta/voice/${ROOM}/tree`);
    const stillThere = alive.every((id) => (tr.body.peers || []).some((p) => p.peerId === id));
    check('branch recovery: survivors listed', stillThere);
    verifyTree(tr.body.tree, alive, 'recovered(' + kidsBefore + ' orphans)');
  } else {
    check('branch recovery: found mid-tree parent', false, 'room too small?');
  }


  for (let i = 0; i < CHURN; i++) {
    const idx = Math.floor(Math.random() * ids.length);
    const id = ids[idx];
    if (!id) continue;
    await api(`/api/beta/voice/${ROOM}/leave`, {
      method: 'POST', body: JSON.stringify({ peerId: id }),
    });
    const r = await api(`/api/beta/voice/${ROOM}/join`, {
      method: 'POST', body: JSON.stringify({ username: 'churn' + i }),
    });
    ids[idx] = r.status === 200 ? r.body.peerId : null;
  }
  const live = ids.filter(Boolean);
  tr = await api(`/api/beta/voice/${ROOM}/tree`);
  verifyTree(tr.body.tree, live, 'churn');


  for (const id of live) {
    await api(`/api/beta/voice/${ROOM}/leave`, {
      method: 'POST', body: JSON.stringify({ peerId: id }),
    }).catch(() => {});
  }

  console.log(`\nDone in ${Date.now() - t0}ms. ${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
  process.exit(failures ? 1 : 0);
})().catch((e) => {
  console.error('Harness error:', e.message);
  process.exit(1);
});
