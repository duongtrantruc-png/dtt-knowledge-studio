globalThis[Symbol.for("dtt.api.p0.lazy.fixture")] = true;
export function create() { return { supports: capability=>capability==="weather.forecast", execute:async()=>({source:"dynamic-import-fixture"}) }; }
