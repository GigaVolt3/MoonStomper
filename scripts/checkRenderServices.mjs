const keys = [
  { name: 'moonstomper2', priority: 2, key: 'REMOVED-SECRET' },
  { name: 'moonstomper3', priority: 3, key: 'REMOVED-SECRET' },
  { name: 'moonstomper4', priority: 4, key: 'REMOVED-SECRET' },
  { name: 'moonstomper5', priority: 5, key: 'REMOVED-SECRET' },
  { name: 'moonstomper6', priority: 6, key: 'REMOVED-SECRET' }
];

async function checkKeys() {
  const results = [];
  for (const item of keys) {
    try {
      const res = await fetch('https://api.render.com/v1/services?limit=20', {
        headers: {
          Authorization: `Bearer ${item.key}`,
          Accept: 'application/json'
        }
      });
      if (!res.ok) {
        results.push({ ...item, status: `Error ${res.status}: ${res.statusText}` });
        continue;
      }
      const data = await res.json();
      const services = data.map(d => ({
        id: d.service.id,
        name: d.service.name,
        type: d.service.type,
        serviceDetails: d.service.serviceDetails?.url || d.service.url || d.service.serviceDetails,
        suspended: d.service.suspended
      }));
      results.push({ ...item, status: 'OK', services });
    } catch (e) {
      results.push({ ...item, status: `Fetch error: ${e.message}` });
    }
  }
  console.log(JSON.stringify(results, null, 2));
}

checkKeys();
