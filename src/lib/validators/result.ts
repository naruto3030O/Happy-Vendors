/**
 * Every validator returns a structured result, never a bare boolean.
 *  - ok:      true when the value passes this check
 *  - code:    stable machine code (pipeline maps codes → finding severity; UI maps → copy)
 *  - message: plain-language explanation, safe to show the person who typed the value
 *  - details: parsed parts / diagnostics (state, holder type, score…) for hints and evidence
 */
export type ValidationResult<D = Record<string, unknown>> = {
  ok: boolean;
  code: string;
  message: string;
  details: D;
};

export function pass<D>(code: string, message: string, details: D): ValidationResult<D> {
  return { ok: true, code, message, details };
}

export function fail<D>(code: string, message: string, details: D): ValidationResult<D> {
  return { ok: false, code, message, details };
}
