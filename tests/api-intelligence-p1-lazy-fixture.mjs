globalThis[Symbol.for('dtt.api.p1.lazy.fixture')]=true;
export function create() {
  return {
    version:'fixture-v1',supports:c=>c==='weather.current',
    execute:async()=>({temperature:28}),
    normalize:r=>({latitude:13.75,longitude:100.5,temperatureC:r.temperature,observedAt:'2026-10-03T00:00:00Z'})
  };
}
