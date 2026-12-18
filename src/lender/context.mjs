
export const COMMON_PURPOSES = Object.freeze(['Stock', 'Equipment', 'Working capital', 'Premises improvement']);

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

export function lenderContext({ dataset, dataSha256, contract, lenderRules }) {
  if (!dataset || !Array.isArray(dataset.cases)) throw new TypeError('the data file has no list of businesses');
  const cases = new Map();
  for (const c of dataset.cases) {
    if (cases.has(c.merchant_id)) throw new TypeError('two businesses share an identifier');
    cases.set(c.merchant_id, deepFreeze(structuredClone(c)));
  }
  const purposes = new Map([...cases].map(([id, c]) => [id, Object.freeze([...new Set([c.purpose, ...COMMON_PURPOSES])])]));
  return Object.freeze({
    cases,
    purposes,
    assessment_id: deepFreeze({ contract: { id: contract.id, version: contract.version, sha256: contract.sha256 }, data_sha256: dataSha256,
      generator_version: dataset.generator.version, seed: dataset.generator.seed }),
    lending_rules: deepFreeze({ id: lenderRules.id, version: lenderRules.version, sha256: lenderRules.sha256 }),
  });
}
